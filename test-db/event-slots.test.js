// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
//
// LGC-174: sign-up slots on an event, through the same entry points the site
// uses: the office's calendar editor, the group email, each person's RSVP link
// (a real form POST), the organiser's buttons and the printed sheet. Mail is
// the fake sender, so nothing is sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, makeHousehold, makePerson, auditFor
} = require('./helpers.js');
const { createFakeSender, createMailer } = require('../lib/mail.js');

let apos;
let sender;
let system;
let people;
let groups;
let users;

const asUser = user => apos.task.getReq({
  user,
  mode: 'draft'
});
const eo = () => apos.eventOffice;
const gid = group => group.aposDocId || group._id;
const inbox = address => sender.outbox().filter(m => m.to === address);

async function refused(promise, pattern = /./) {
  try {
    await promise;
  } catch (error) {
    assert.ok([ 'forbidden', 'invalid', 'notfound' ].includes(error.name), `expected a refusal, got ${error.name}: ${error.message}`);
    assert.match(error.data && error.data.message ? error.data.message : error.message, pattern);
    return;
  }
  assert.fail('expected a refusal, but it was allowed');
}

// A form POST to someone's RSVP link, as their browser sends it.
async function answer(token, body) {
  const res = await apos.http.post(`/rsvp/${token}`, {
    send: 'form',
    body,
    fullResponse: true,
    originalResponse: true
  });
  return {
    status: res.status,
    html: await res.text()
  };
}
const page = async token => apos.http.get(`/rsvp/${token}`, { parse: false });

const form = (extra = {}) => ({
  title: 'Fellowship supper',
  startDate: '2031-05-04',
  startTime: '18:00',
  endTime: '19:30',
  place: 'Fellowship hall',
  publicEvent: false,
  ...extra
});

// An event for group A with slots, published and emailed to the group.
// Returns the event's draft and each member's RSVP token by first name.
async function setUp(slots, extra = {}) {
  const piece = await eo().create(asUser(users.office), form({
    forGroup: gid(groups.A),
    slots,
    ...extra
  }));
  await eo().notify(asUser(users.office), piece._id);
  const rows = await eo().rsvps.find({ eventId: piece.aposDocId }).toArray();
  const tokens = {};
  for (const row of rows) {
    tokens[row.name.split(' ')[0]] = row._id;
  }
  const draft = await apos.doc.db.findOne({
    aposDocId: piece.aposDocId,
    aposMode: 'draft'
  });
  return {
    piece: draft,
    tokens,
    slotId: name => draft.slots.find(slot => slot.name === name)._id
  };
}
const signups = piece => eo().slotSignups.find({ eventId: piece.aposDocId }).sort({ at: 1 }).toArray();
const rsvpOf = (piece, token) => eo().rsvps.findOne({ _id: token });

test.before(async () => {
  sender = createFakeSender();
  apos = await start({
    'church-roles': {},
    'event-office': {},
    'church-signin': {
      options: {
        mail: createMailer({
          sender,
          allowlist: [ '@example.com' ]
        })
      }
    }
  });
  system = apos.task.getReq({ mode: 'draft' });
  const home = await makeHousehold(apos, system);
  const mk = (firstName, extra = {}) => makePerson(apos, system, home, {
    firstName,
    lastName: 'Slots',
    email: `${firstName.toLowerCase()}@example.com`,
    phone: '555-0100',
    ...extra
  });
  people = {
    office: await mk('Office', { officeAdmin: true }),
    leaderA: await mk('Leadera'),
    leaderB: await mk('Leaderb'),
    ann: await mk('Ann'),
    ben: await mk('Ben'),
    cat: await mk('Cat'),
    dan: await mk('Dan'),
    paper: await mk('Paper')
  };
  const members = [ people.ann, people.ben, people.cat, people.dan ].map(p => p._id);
  groups = {
    A: await apos.group.insert(system, {
      ...apos.group.newInstance(),
      title: 'Supper club',
      groupType: 'fellowship',
      membersIds: members,
      leadersIds: [ people.leaderA._id ]
    }),
    B: await apos.group.insert(system, {
      ...apos.group.newInstance(),
      title: 'Choir',
      groupType: 'fellowship',
      leadersIds: [ people.leaderB._id ]
    })
  };
  const user = (person, role) => ({
    _id: `user-${person._id}`,
    username: `person-${person._id}`,
    title: person.title,
    role,
    personId: person._id
  });
  users = {
    office: user(people.office, 'admin'),
    leaderA: user(people.leaderA, 'guest'),
    leaderB: user(people.leaderB, 'guest'),
    ann: user(people.ann, 'guest')
  };
});
test.after(async () => {
  await destroy(apos);
});

test('slots on an event turn RSVP on, and each slot keeps its name and places', async () => {
  const { piece } = await setUp([ {
    name: 'Greeter',
    count: 2
  } ]);
  assert.equal(piece.rsvp, true);
  assert.deepEqual(piece.slots.map(s => [ s.name, s.count ]), [ [ 'Greeter', 2 ] ]);
});

test('taking a slot makes you a yes (for 1), confirms by email, and is audited', async () => {
  const { piece, tokens, slotId } = await setUp([ {
    name: 'Desserts',
    count: 2
  } ]);
  const before = inbox('ann@example.com').length;
  const res = await answer(tokens.Ann, { slot: slotId('Desserts') });
  assert.equal(res.status, 200);
  assert.match(res.html, /Desserts/);
  const row = await rsvpOf(piece, tokens.Ann);
  assert.equal(row.answer, 'yes');
  assert.equal(row.count, 1);
  const [ s ] = await signups(piece);
  assert.equal(s.state, 'filled');
  const mail = inbox('ann@example.com').slice(before);
  assert.equal(mail.length, 1);
  assert.match(mail[0].text, /Desserts/);
  assert.match(mail[0].text, new RegExp(`/rsvp/${tokens.Ann}`));
  const trail = await auditFor(apos, piece.aposDocId);
  assert.ok(trail.some(e => e.recordType === 'event-slots' && e.changes.some(c => /Desserts: Ann Slots \(filled\)/.test(c.new))));
  assert.equal(trail.at(-1).by.username, 'rsvp-link');
});

test('a full slot refuses a new name, and that offer goes to "also offered"', async () => {
  const { piece, tokens, slotId } = await setUp([ {
    name: 'Greeter',
    count: 1
  } ]);
  await answer(tokens.Ann, {
    answer: 'yes',
    count: 2,
    slot: slotId('Greeter')
  });
  const res = await answer(tokens.Ben, { slot: slotId('Greeter') });
  assert.match(res.html, /organiser has your offer/);
  const list = await signups(piece);
  assert.deepEqual(list.map(s => [ s.name, s.state ]), [ [ 'Ann Slots', 'filled' ], [ 'Ben Slots', 'offered' ] ]);
  // Ann's own count stays as she said.
  assert.equal((await rsvpOf(piece, tokens.Ann)).count, 2);
  // The organiser sees the offer; a member's page doesn't.
  const view = await eo().rsvpList(asUser(users.office), piece._id);
  assert.deepEqual(view.slots[0].offered.map(o => o.name), [ 'Ben Slots' ]);
  assert.doesNotMatch(await page(tokens.Cat), /Ben Slots/);
});

test('changing to "no" asks first, then clears only your slots', async () => {
  const { piece, tokens, slotId } = await setUp([ {
    name: 'Setup',
    count: 3
  }, {
    name: 'Cleanup',
    count: 3
  } ]);
  await answer(tokens.Ann, { slot: [ slotId('Setup'), slotId('Cleanup') ] });
  await answer(tokens.Ben, { slot: slotId('Setup') });
  // The first "no" names the slots and saves nothing.
  const ask = await answer(tokens.Ann, {
    answer: 'no',
    slot: [ slotId('Setup'), slotId('Cleanup') ]
  });
  assert.match(ask.html, /takes you out of these slots/);
  assert.match(ask.html, /name="confirmNo"/);
  assert.equal((await rsvpOf(piece, tokens.Ann)).answer, 'yes');
  assert.equal((await signups(piece)).length, 3);
  // Confirmed: Ann's two go, Ben's stays.
  await answer(tokens.Ann, {
    answer: 'no',
    confirmNo: 'yes'
  });
  assert.equal((await rsvpOf(piece, tokens.Ann)).answer, 'no');
  assert.deepEqual((await signups(piece)).map(s => s.name), [ 'Ben Slots' ]);
});

test('the roster an invited member sees has names but no email, phone or address', async () => {
  const { tokens, slotId } = await setUp([ {
    name: 'Greeter',
    count: 2
  } ]);
  await answer(tokens.Ann, { slot: slotId('Greeter') });
  const html = await page(tokens.Cat);
  assert.match(html, /Ann Slots/);
  assert.match(html, /1 of 2 places open/);
  assert.doesNotMatch(html, /ann@example\.com|555-0100/);
});

test('slots on one occurrence don\'t appear on another', async () => {
  const series = await eo().create(asUser(users.office), form({
    title: 'Weekly supper',
    forGroup: gid(groups.A),
    repeat: 'weekly',
    repeatEnds: 'count',
    repeatCount: 2,
    slots: [ {
      name: 'Soup',
      count: 2
    } ]
  }));
  const all = await apos.event.seriesOf(system, series.eventGroupId);
  assert.equal(all.length, 2);
  // Each date has the slot, copied from the series.
  assert.deepEqual(all.map(o => (o.slots || []).map(s => s.name)), [ [ 'Soup' ], [ 'Soup' ] ]);
  await eo().notify(asUser(users.office), all[0]._id);
  const row = await eo().rsvps.findOne({
    eventId: all[0].aposDocId,
    name: 'Ann Slots'
  });
  await answer(row._id, { slot: all[0].slots[0]._id });
  assert.equal((await signups(all[0])).length, 1);
  assert.equal((await signups(all[1])).length, 0);
  const second = await eo().rsvpList(asUser(users.office), all[1]._id);
  assert.deepEqual(second.slots[0].names, []);
});

test('a leader adds slots only to their own group\'s events', async () => {
  const own = await eo().create(asUser(users.leaderA), form({
    title: 'Club potluck',
    forGroup: gid(groups.A)
  }));
  const choir = await eo().create(asUser(users.leaderB), form({
    title: 'Choir social',
    forGroup: gid(groups.B)
  }));
  const withSlots = (piece) => ({
    ...form({
      title: piece.title,
      forGroup: piece.forGroup
    }),
    slots: [ {
      name: 'Drinks',
      count: 2
    } ]
  });
  await eo().edit(asUser(users.leaderA), own._id, 'this', withSlots(own));
  assert.deepEqual((await apos.doc.db.findOne({ _id: own._id })).slots.map(s => s.name), [ 'Drinks' ]);
  await refused(eo().edit(asUser(users.leaderA), choir._id, 'this', withSlots(choir)));
  assert.deepEqual((await apos.doc.db.findOne({ _id: choir._id })).slots || [], []);
  // Nor can a leader work another group's sign-ups or print its sheet.
  await refused(eo().rsvpList(asUser(users.leaderA), choir._id));
  await refused(eo().slotAction(asUser(users.leaderA), {
    id: choir._id,
    action: 'remove',
    signupId: 'x'
  }));
});

test('the organiser moves and removes; removing leaves the RSVP a yes', async () => {
  const { piece, tokens, slotId } = await setUp([ {
    name: 'Greeter',
    count: 1
  }, {
    name: 'Usher',
    count: 1
  } ]);
  await answer(tokens.Ann, { slot: slotId('Greeter') });
  await answer(tokens.Ben, { slot: slotId('Greeter') });
  let [ ann, ben ] = await signups(piece);
  assert.equal(ben.state, 'offered');
  // A full slot can't take Ben; Usher can.
  await refused(eo().slotAction(asUser(users.leaderA), {
    id: piece._id,
    action: 'move',
    signupId: ben._id,
    slotId: slotId('Greeter')
  }), /full/);
  await eo().slotAction(asUser(users.leaderA), {
    id: piece._id,
    action: 'move',
    signupId: ben._id,
    slotId: slotId('Usher')
  });
  [ ann, ben ] = await signups(piece);
  assert.deepEqual([ ben.slotId, ben.state ], [ slotId('Usher'), 'filled' ]);
  await eo().slotAction(asUser(users.leaderA), {
    id: piece._id,
    action: 'remove',
    signupId: ann._id
  });
  assert.equal((await signups(piece)).length, 1);
  assert.equal((await rsvpOf(piece, tokens.Ann)).answer, 'yes');
  const trail = await auditFor(apos, piece.aposDocId);
  assert.ok(trail.some(e => e.changes.some(c => /Greeter: Ann Slots/.test(c.old || '') && !c.new)));
  assert.equal(trail.at(-1).by.username, users.leaderA.username);
});

test('the office enters a paper sign-up: a yes, a place and a confirmation email', async () => {
  const { piece, slotId } = await setUp([ {
    name: 'Desserts',
    count: 4
  } ]);
  // Only the office.
  await refused(eo().slotAction(asUser(users.leaderA), {
    id: piece._id,
    action: 'paper',
    slotId: slotId('Desserts'),
    personId: people.paper._id
  }), /office/);
  const before = inbox('paper@example.com').length;
  const done = await eo().slotAction(asUser(users.office), {
    id: piece._id,
    action: 'paper',
    slotId: slotId('Desserts'),
    personId: people.paper._id
  });
  assert.deepEqual(done.taken, [ 'Desserts' ]);
  assert.equal(done.emailed, true);
  const row = await eo().rsvps.findOne({
    eventId: piece.aposDocId,
    personId: people.paper._id
  });
  assert.equal(row.answer, 'yes');
  assert.equal(inbox('paper@example.com').length, before + 1);
  const listed = await eo().paperPeople(asUser(users.office));
  assert.ok(listed.some(p => p.name === 'Paper Slots'));
  assert.doesNotMatch(JSON.stringify(listed), /@|555-0100/);
  await refused(eo().paperPeople(asUser(users.leaderA)));
});

test('the printed sheet lists the filled names and the right number of blank lines', async () => {
  const { piece, tokens, slotId } = await setUp([ {
    name: 'Greeter',
    count: 3
  } ]);
  await answer(tokens.Ann, { slot: slotId('Greeter') });
  const html = await apos.http.get(`/calendar/edit/sheet?id=${encodeURIComponent(piece._id)}`, {
    parse: false,
    jar: null
  }).catch(e => e);
  // Signed out, the page doesn't exist.
  assert.equal(html.status, 404);
  const rows = (await eo().rsvpList(asUser(users.office), piece._id)).slots;
  assert.equal(rows[0].open, 2);
  const { sheetRows } = require('../lib/event-slots.js');
  const sheet = sheetRows(piece.slots, await signups(piece));
  assert.deepEqual(sheet[0].lines, [ 'Ann Slots', '', '' ]);
});

test('a change of time, or a cancellation, goes to everyone who answered, and only them', async () => {
  const { piece, tokens, slotId } = await setUp([ {
    name: 'Greeter',
    count: 2
  } ], { title: 'Movable supper' });
  await answer(tokens.Ann, { slot: slotId('Greeter') });
  await answer(tokens.Ben, {
    answer: 'no',
    count: 1
  });
  // Cat and Dan never answer.
  const counts = () => [ 'ann', 'ben', 'cat', 'dan' ].map(n => inbox(`${n}@example.com`).filter(m => /Movable supper/.test(m.subject)).length);
  const before = counts();
  // A title-only edit tells nobody.
  await eo().edit(asUser(users.office), piece._id, 'this', form({
    title: 'Movable supper!',
    forGroup: gid(groups.A),
    slots: piece.slots
  }));
  assert.deepEqual(counts(), before);
  await eo().edit(asUser(users.office), piece._id, 'this', form({
    title: 'Movable supper',
    startTime: '18:30',
    forGroup: gid(groups.A),
    slots: piece.slots
  }));
  const moved = counts();
  assert.deepEqual(moved.map((n, i) => n - before[i]), [ 1, 1, 0, 0 ]);
  const annMail = inbox('ann@example.com').at(-1);
  assert.match(annMail.subject, /Changed/);
  assert.match(annMail.text, /6:30/);
  assert.match(annMail.text, /Greeter/);
  await eo().setStatus(asUser(users.office), piece._id, 'this', 'cancelled');
  const after = counts();
  assert.deepEqual(after.map((n, i) => n - moved[i]), [ 1, 1, 0, 0 ]);
  assert.match(inbox('ben@example.com').at(-1).subject, /Cancelled/);
});
