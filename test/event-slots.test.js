// LGC-174: the sign-up slot rules, apart from the database.
const test = require('node:test');
const assert = require('node:assert/strict');
const slots = require('../lib/event-slots.js');
const { readForm, changesFrom } = require('../lib/event-office.js');

let n = 0;
const id = () => `new${++n}`;
const greeter = {
  _id: 'g',
  name: 'Greeter',
  count: 2
};
const desserts = {
  _id: 'd',
  name: 'Desserts',
  count: 1
};
const signup = (extra) => ({
  _id: `s${++n}`,
  eventId: 'e1',
  state: 'filled',
  at: `2031-05-01T10:00:0${n % 10}.000Z`,
  ...extra
});

test('readSlots keeps named rows, checks the counts and keeps known ids', () => {
  const out = slots.readSlots([
    {
      id: 'g',
      name: '  Greeter  ',
      count: 2
    },
    {
      name: '',
      count: 3
    },
    {
      name: 'Desserts',
      count: '6'
    }
  ], id);
  assert.deepEqual(out.map(s => [ s.name, s.count ]), [ [ 'Greeter', 2 ], [ 'Desserts', 6 ] ]);
  assert.equal(out[0]._id, 'g');
  assert.match(out[1]._id, /^new\d+$/);
  assert.deepEqual(slots.readSlots(undefined, id), []);
  for (const bad of [ [ {
    name: 'A',
    count: 0
  } ], [ {
    name: 'A',
    count: 51
  } ], [ {
    name: 'A',
    count: 1.5
  } ], [ {
    name: 'x'.repeat(81),
    count: 1
  } ], 'nope' ]) {
    assert.throws(() => slots.readSlots(bad, id), error => error.name === 'invalid' && error.field === 'slots');
  }
  const many = Array.from({ length: 21 }, (v, i) => ({
    name: `S${i}`,
    count: 1
  }));
  assert.throws(() => slots.readSlots(many, id), /Up to 20/);
  // A duplicated or malformed id gets a fresh one.
  const dup = slots.readSlots([ {
    id: 'g',
    name: 'A',
    count: 1
  }, {
    id: 'g',
    name: 'B',
    count: 1
  }, {
    id: 'bad id!',
    name: 'C',
    count: 1
  } ], id);
  assert.equal(new Set(dup.map(s => s._id)).size, 3);
});

test('the editor form: slots turn RSVP on, and a slot change is a change', () => {
  const base = {
    title: 'Supper',
    startDate: '2031-05-04',
    allDay: true
  };
  const plain = readForm(base);
  assert.deepEqual(plain.slots, []);
  assert.equal(plain.rsvp, false);
  const withSlots = readForm({
    ...base,
    slots: [ {
      name: 'Desserts',
      count: 6
    } ]
  });
  assert.equal(withSlots.rsvp, true);
  const stored = {
    ...plain,
    slots: [ greeter ]
  };
  assert.deepEqual(changesFrom(stored, {
    ...plain,
    slots: [ { ...greeter } ]
  }), {});
  assert.ok('slots' in changesFrom(stored, {
    ...plain,
    slots: [ {
      ...greeter,
      count: 3
    } ]
  }));
});

test('a full slot takes no new name: the offer goes to "also offered"', () => {
  const taken = [ signup({
    slotId: 'd',
    rsvpId: 'r1',
    name: 'Pat'
  }) ];
  assert.equal(slots.placeFor(desserts, []), 'filled');
  assert.equal(slots.placeFor(desserts, taken), 'offered');
  // Offers don't take a place.
  assert.equal(slots.placeFor(greeter, [ signup({
    slotId: 'g',
    rsvpId: 'r2',
    state: 'offered'
  }) ]), 'filled');
});

test('two people taking the last place at once: the later one becomes an offer', () => {
  const first = signup({
    slotId: 'd',
    rsvpId: 'r1',
    at: '2031-05-01T10:00:00.000Z'
  });
  const second = signup({
    slotId: 'd',
    rsvpId: 'r2',
    at: '2031-05-01T10:00:00.005Z'
  });
  assert.deepEqual(slots.overflow(desserts, [ second, first ]), [ second._id ]);
  assert.deepEqual(slots.overflow(desserts, [ first ]), []);
});

test('the roster shows names and open places, never contact details; offers only to the organiser', () => {
  const rows = [
    signup({
      slotId: 'g',
      rsvpId: 'r1',
      name: 'Pat Office',
      email: 'pat@example.com',
      phone: '555'
    }),
    signup({
      slotId: 'd',
      rsvpId: 'r2',
      name: 'Sam Baker'
    }),
    signup({
      slotId: 'd',
      rsvpId: 'r3',
      name: 'Lee Late',
      state: 'offered'
    })
  ];
  const member = slots.slotView([ greeter, desserts ], rows, { rsvpId: 'r3' });
  assert.deepEqual(member.map(s => [ s.name, s.open, s.names, s.mine ]), [
    [ 'Greeter', 1, [ 'Pat Office' ], null ],
    [ 'Desserts', 0, [ 'Sam Baker' ], 'offered' ]
  ]);
  const text = JSON.stringify(member);
  assert.doesNotMatch(text, /@|555|Lee Late/);
  assert.equal(member[0].offered, undefined);
  const organiser = slots.slotView([ greeter, desserts ], rows, { organiser: true });
  assert.deepEqual(organiser[1].offered.map(o => o.name), [ 'Lee Late' ]);
  assert.doesNotMatch(JSON.stringify(organiser), /@|555/);
});

test('the answer page: only the event\'s own slots count, and plan() adds and drops', () => {
  assert.deepEqual(slots.readChoice({ slot: [ 'g', 'x', 'g' ] }, [ greeter, desserts ]), [ 'g' ]);
  assert.deepEqual(slots.readChoice({ slot: 'd' }, [ greeter, desserts ]), [ 'd' ]);
  assert.deepEqual(slots.readChoice({}, [ greeter ]), []);
  const held = [ signup({
    slotId: 'g',
    rsvpId: 'r1'
  }), signup({
    slotId: 'g',
    rsvpId: 'r2'
  }) ];
  const p = slots.plan(held, 'r1', [ 'd' ]);
  assert.deepEqual(p.add, [ 'd' ]);
  assert.deepEqual(p.drop.map(s => s.rsvpId), [ 'r1' ]);
  // Asking for nothing drops all of r1's, and leaves r2's alone.
  assert.deepEqual(slots.plan(held, 'r1', []).drop.map(s => s.rsvpId), [ 'r1' ]);
});

test('the printed sheet lists the filled names and a blank line per open place', () => {
  const rows = slots.sheetRows([ greeter, {
    _id: 'x',
    name: 'Setup',
    count: 3
  } ], [ signup({
    slotId: 'g',
    rsvpId: 'r1',
    name: 'Pat'
  }), signup({
    slotId: 'g',
    rsvpId: 'r9',
    name: 'Offered',
    state: 'offered'
  }) ]);
  assert.deepEqual(rows, [
    {
      name: 'Greeter',
      count: 2,
      lines: [ 'Pat', '' ]
    },
    {
      name: 'Setup',
      count: 3,
      lines: [ '', '', '' ]
    }
  ]);
});

test('changeKind: date, time, place and a cancellation count; other edits don\'t', () => {
  const before = {
    startDate: '2031-05-04',
    endDate: '2031-05-04',
    startTime: '18:00:00',
    endTime: '19:00:00',
    allDay: false,
    place: 'Hall',
    status: 'scheduled',
    title: 'Supper'
  };
  assert.equal(slots.changeKind(before, {
    ...before,
    title: 'Potluck supper'
  }), null);
  assert.equal(slots.changeKind(before, {
    ...before,
    place: 'Park'
  }), 'changed');
  assert.equal(slots.changeKind(before, {
    ...before,
    startTime: '18:30:00'
  }), 'changed');
  assert.equal(slots.changeKind(before, {
    ...before,
    startDate: '2031-05-11'
  }), 'changed');
  assert.equal(slots.changeKind(before, {
    ...before,
    allDay: true
  }), 'changed');
  assert.equal(slots.changeKind(before, {
    ...before,
    status: 'cancelled'
  }), 'cancelled');
  assert.equal(slots.changeKind({
    ...before,
    status: 'cancelled'
  }, {
    ...before,
    status: 'cancelled'
  }), null);
  assert.equal(slots.changeKind(null, before), null);
  // LGC-157: newly postponed is told once.
  assert.equal(slots.changeKind(before, { ...before, status: 'postponed' }), 'postponed');
  assert.equal(slots.changeKind({ ...before, status: 'postponed' }, { ...before, status: 'postponed' }), null);
});

test('the confirmation and change emails say what they should', () => {
  // The footer is only the site's name: it doesn't echo the rest of the data.
  const t = (key, data) => (key === 'church:groupNoticeFooter' ? key : `${key}${data ? JSON.stringify(data) : ''}`);
  const person = {
    email: 'pat@example.com',
    firstName: 'Pat'
  };
  const mail = slots.confirmation(person, {
    title: 'Supper',
    when: 'Sunday',
    place: 'Hall',
    taken: [ 'Greeter' ],
    offered: [ 'Desserts' ],
    rsvpUrl: 'https://x/rsvp/abc'
  }, t);
  assert.equal(mail.to, 'pat@example.com');
  assert.match(mail.text, /slotMailTaken.*Greeter/);
  assert.match(mail.text, /slotMailOffered.*Desserts/);
  assert.match(mail.text, /rsvp\/abc/);
  const moved = slots.changeNotice(person, {
    kind: 'changed',
    title: 'Supper',
    when: 'Monday',
    slots: [ 'Greeter' ],
    rsvpUrl: 'https://x/rsvp/abc'
  }, t);
  assert.match(moved.subject, /rsvpChangeSubjectMoved/);
  assert.match(moved.text, /Greeter/);
  const cancelled = slots.changeNotice(person, {
    kind: 'cancelled',
    title: 'Supper',
    when: 'Monday',
    slots: [ 'Greeter' ],
    rsvpUrl: 'https://x/rsvp/abc'
  }, t);
  assert.match(cancelled.subject, /rsvpChangeSubjectCancelled/);
  assert.doesNotMatch(cancelled.text, /rsvp\/abc|Greeter/);
  const postponed = slots.changeNotice(person, {
    kind: 'postponed',
    title: 'Supper',
    when: 'Monday',
    slots: [ 'Greeter' ],
    rsvpUrl: 'https://x/rsvp/abc'
  }, t);
  assert.match(postponed.subject, /rsvpChangeSubjectPostponed/);
  assert.match(postponed.text, /rsvpChangePostponedLine/);
  assert.doesNotMatch(postponed.text, /rsvp\/abc|Greeter/);
});
