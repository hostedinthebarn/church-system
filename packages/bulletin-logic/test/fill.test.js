import './clock.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysIso, isSunday, longDate, whenText, daysText, textToBlocks, fillServing, fillEvents, fillBirthdays, pillDate, celebrationRows,
  sundayOnOrAfter, POST_SUMMARY_MAX, postItem, appendItem
} from '../src/index.js';

test('dates', () => {
  assert.equal(addDaysIso('2026-11-15', 7), '2026-11-22');
  assert.equal(addDaysIso('2026-12-28', 7), '2027-01-04');
  assert.equal(isSunday('2026-11-15'), true);
  assert.equal(isSunday('2026-11-16'), false);
  assert.equal(longDate('2026-11-15'), 'Sunday, November 15, 2026');
  assert.throws(() => longDate('15/11/2026'), /YYYY-MM-DD/);
  assert.throws(() => longDate(undefined), /YYYY-MM-DD/);
});

test('whenText is in Chicago time', () => {
  assert.equal(whenText('2026-11-22T00:30:00Z'), 'Sat, Nov 21 at 6:30 pm');
  assert.equal(whenText('2026-11-22T16:00:00Z'), 'Sun, Nov 22 at 10 am');
});

test('daysText: an all-day event prints its days and never a time', () => {
  assert.equal(daysText('2026-12-19', '2026-12-21'), 'Sat, Dec 19 to Mon, Dec 21');
  assert.equal(daysText('2026-12-19', '2026-12-19'), 'Sat, Dec 19');
  assert.equal(daysText('2026-12-19'), 'Sat, Dec 19');
});

test('textToBlocks: paragraphs, lists, nothing else', () => {
  assert.deepEqual(textToBlocks(''), []);
  assert.deepEqual(textToBlocks(undefined), []);
  assert.deepEqual(textToBlocks('One\nstill one\n\nTwo'), [
    { type: 'text', text: 'One\nstill one' }, { type: 'text', text: 'Two' }
  ]);
  assert.deepEqual(textToBlocks('Intro\n- a\n* b\nafter\n\n- c'), [
    { type: 'text', text: 'Intro' },
    { type: 'list', items: [ 'a', 'b' ] },
    { type: 'text', text: 'after' },
    { type: 'list', items: [ 'c' ] }
  ]);
  assert.deepEqual(textToBlocks('<b>x</b>'), [ { type: 'text', text: '<b>x</b>' } ]);
});

const roles = [
  { role: 'songLeader', label: 'Song leader', slots: 1 },
  { role: 'greeters', label: 'Greeters', slots: 2 }
];
const names = { a: 'Ann A', b: 'Bob B', c: 'Cy C' };

test('fillServing: this Sunday and next, unfilled shown, nobody invented', () => {
  const assignments = [
    { role: 'songLeader', date: '2026-11-15', slot: 0, person: 'a' },
    { role: 'greeters', date: '2026-11-15', slot: 1, person: 'b' },
    { role: 'greeters', date: '2026-11-22', slot: 0, person: 'c' },
    { role: 'songLeader', date: '2026-11-22', slot: 0, person: null },
    { role: 'songLeader', date: '2026-12-06', slot: 0, person: 'a' }
  ];
  const out = fillServing({ assignments, names, sunday: '2026-11-15', roles });
  assert.equal(out.groups[0].heading, 'Those Serving Today');
  assert.equal(out.groups[1].heading, 'Those to Serve Next Sunday');
  assert.equal(out.groups[1].date, '2026-11-22');
  assert.deepEqual(out.groups[0].rows[0].names, [ 'Ann A' ]);
  assert.deepEqual(out.groups[0].rows[1].names, [ null, 'Bob B' ]);
  assert.deepEqual(out.groups[1].rows[0].names, [ null ]);
  assert.deepEqual(out.groups[1].rows[1].names, [ 'Cy C', null ]);
  assert.equal(out.unfilled, 3);
  // Which Sunday the gaps are on, so the bulletin can send the office to
  // the right month's roster.
  assert.deepEqual(out.unfilledByDate, { '2026-11-15': 1, '2026-11-22': 2 });
});

test('fillServing: a monthly role (date null) covers both Sundays; unknown people stay unfilled; default roles', () => {
  const out = fillServing({
    assignments: [ { role: 'songLeader', date: null, slot: 0, person: 'a' }, { role: 'greeters', date: null, slot: 5, person: 'zz' } ],
    names, sunday: '2026-11-15', roles
  });
  assert.deepEqual(out.groups[0].rows[0].names, [ 'Ann A' ]);
  assert.deepEqual(out.groups[1].rows[0].names, [ 'Ann A' ]);
  assert.deepEqual(out.groups[0].rows[1].names, [ null, null ]);
  const dflt = fillServing({ sunday: '2026-11-15' });
  assert.equal(dflt.groups[0].rows.length, 6);
  assert.equal(dflt.unfilled, 2 * (1 + 1 + 1 + 1 + 2 + 4));
});

const ev = (id, startsAt, extra = {}) => ({
  id, title: id, startsAt, announceFrom: '2026-11-01T00:00:00Z', isRegularService: false, status: 'scheduled', ...extra
});

test('fillEvents: an all-day event has no time', () => {
  const events = [
    ev('gospel', '2026-11-21T06:00:00Z', { allDay: true, startDate: '2026-11-21', endDate: '2026-11-23' }),
    ev('meal', '2026-11-22T18:00:00Z')
  ];
  const { candidates } = fillEvents({ events, printDate: '2026-11-15' });
  assert.deepEqual(candidates.map(c => c.when), [ 'Sat, Nov 21 to Mon, Nov 23', 'Sun, Nov 22 at 12 pm' ]);
});

test('fillEvents: public ticked, members-only unticked until the office ticks it', () => {
  const events = [
    ev('potluck', '2026-11-22T17:00:00Z', { location: 'Fellowship hall' }),
    ev('elders', '2026-11-23T00:30:00Z', { visibility: 'members' }),
    ev('cancelled', '2026-11-24T00:30:00Z', { status: 'cancelled' }),
    ev('changed', '2026-11-25T00:30:00Z', { status: 'changed' }),
    ev('unticked-by-event', '2026-11-26T00:30:00Z', { inBulletin: false }),
    ev('far', '2027-01-01T00:30:00Z'),
    ev('regular', '2026-11-22T16:00:00Z', { isRegularService: true })
  ];
  const one = fillEvents({ events, printDate: '2026-11-15' });
  const ids = list => list.map(e => e.id);
  assert.deepEqual(ids(one.candidates), [ 'potluck', 'elders', 'cancelled', 'changed', 'unticked-by-event' ]);
  assert.deepEqual(ids(one.included), [ 'potluck', 'cancelled', 'changed' ]);
  assert.equal(one.candidates[0].location, 'Fellowship hall');
  assert.equal(one.candidates[2].statusLabel, 'CANCELLED');
  assert.equal(one.candidates[3].statusLabel, 'CHANGED');
  assert.equal(one.candidates[0].statusLabel, '');
  assert.equal(one.candidates[1].memberOnly, true);
  assert.equal(one.candidates[1].location, '');

  const two = fillEvents({
    events,
    printDate: '2026-11-15',
    choices: {
      elders: { membersOk: true },
      potluck: { include: false },
      'unticked-by-event': { include: true }
    }
  });
  assert.deepEqual(ids(two.included), [ 'elders', 'cancelled', 'changed', 'unticked-by-event' ]);
  // Ticking "members OK" and then unticking it again keeps it out.
  const three = fillEvents({ events, printDate: '2026-11-15', choices: { elders: { membersOk: true, include: false } } });
  assert.ok(!ids(three.included).includes('elders'));
  assert.deepEqual(fillEvents({ printDate: '2026-11-15' }).included, []);
});

const person = (id, name, dateOfBirth, extra = {}) => ({ id, name, dateOfBirth, ...extra });

test('fillBirthdays: adults only, with the leak cases', () => {
  const people = [
    person('adult', 'Ann Adult', '1980-11-17'),
    person('minor', 'Kid Minor', '2015-11-17'),
    person('turns18', 'Tess Teen', '2008-11-17'),
    person('dead', 'Dan Dead', '1950-11-17', { inactiveReason: 'deceased' }),
    person('hidden', 'Hal Hidden', '1970-11-18', { hiddenFields: [ 'birthday' ] }),
    person('nodob', 'No Dob', ''),
    person('other-week', 'Ola Later', '1970-12-30'),
    person('a1', 'Gil Groom', '1975-03-01', { hiddenFields: [ 'email' ] }),
    person('a2', 'Bea Bride', '1976-03-01'),
    person('w1', 'Walt Widower', '1960-03-19'),
    person('w2', 'Wendy Wife', '1961-03-19', { inactiveReason: 'deceased' }),
    person('h1', 'Hugh Hide', '1960-03-20', { hiddenFields: [ 'anniversary' ] }),
    person('h2', 'Hana Hide', '1961-03-20'),
    person('m1', 'Mia Minor', '2012-03-21'),
    person('m2', 'Max Adult', '1970-03-21'),
    person('d1', 'Dee Dead', '1960-03-22'),
    person('d2', 'Del Dead', '1961-03-22')
  ];
  const relationships = [
    { personA: 'a1', personB: 'a2', anniversary: '2001-11-16' },
    { personA: 'w1', personB: 'w2', anniversary: '1990-11-19' },
    { personA: 'h1', personB: 'h2', anniversary: '1990-11-20' },
    { personA: 'm1', personB: 'm2', anniversary: '1990-11-21' },
    { personA: 'd1', personB: 'd2', anniversary: '1990-11-22', deceased: true },
    { personA: 'ghost', personB: 'a2', anniversary: '1990-11-17' },
    { personA: 'a1', personB: 'a2', anniversary: '' }
  ];
  const items = fillBirthdays({ people, relationships, from: '2026-11-15' });
  const texts = items.map(i => i.text);
  assert.deepEqual(texts, [ 'Gil Groom & Bea Bride', 'Ann Adult', 'Tess Teen' ]);
  assert.deepEqual(items.map(i => i.kind), [ 'anniversary', 'birthday', 'birthday' ]);
  const everything = JSON.stringify(items);
  for (const leak of [ 'Kid', 'Dan', 'Hal', 'Walt', 'Wendy', 'Hugh', 'Hana', 'Mia', 'Dee', 'Del', 'Ola', 'No Dob' ]) {
    assert.ok(!everything.includes(leak), `${leak} leaked`);
  }
  assert.ok(items.every(i => /^2026-11-\d\d$/.test(i.date)));
});

test('fillBirthdays: 18th birthday this week counts; the day before does not; 29 Feb', () => {
  const people = [
    person('t', 'Tess', '2008-11-15'),
    person('u', 'Uma', '2008-11-16'),
    person('l', 'Leap', '1996-02-29'),
    person('m', 'Leapa', '1996-02-29')
  ];
  assert.deepEqual(fillBirthdays({ people, from: '2026-11-15' }).map(i => i.text), [ 'Tess', 'Uma' ]);
  assert.deepEqual(fillBirthdays({ people, from: '2027-02-25' }).map(i => i.text), [ 'Leap', 'Leapa' ]);
  assert.deepEqual(fillBirthdays({ people, from: '2028-02-25' }).map(i => i.date), [ '2028-02-29', '2028-02-29' ]);
  assert.deepEqual(fillBirthdays({ from: '2026-11-15' }), []);
});

// LGC-136: the announcements slide's rows.
test('pillDate: the slide\'s "Dec. 7th" form', () => {
  assert.equal(pillDate('2026-12-07'), 'Dec. 7th');
  assert.equal(pillDate('2026-12-01'), 'Dec. 1st');
  assert.equal(pillDate('2026-12-02'), 'Dec. 2nd');
  assert.equal(pillDate('2026-12-03'), 'Dec. 3rd');
  assert.equal(pillDate('2026-12-11'), 'Dec. 11th');
  assert.equal(pillDate('2026-12-12'), 'Dec. 12th');
  assert.equal(pillDate('2026-12-13'), 'Dec. 13th');
  assert.equal(pillDate('2026-12-21'), 'Dec. 21st');
  assert.equal(pillDate('2026-12-22'), 'Dec. 22nd');
  assert.equal(pillDate('2026-12-23'), 'Dec. 23rd');
  assert.equal(pillDate('2026-05-30'), 'May 30th');
});

test('celebrationRows: Monday to Saturday after the Sunday, across the year end, empty days left off', () => {
  const people = [
    { ...person('sun', 'On Sunday', '1970-12-27') },
    { ...person('mon', 'Mo Monday', '1970-12-28') },
    { ...person('mon2', 'Mae Monday', '1971-12-28') },
    { ...person('sat', 'Sal Saturday', '1970-01-02') },
    { ...person('sun2', 'Next Sunday', '1970-01-03') },
    { ...person('h1', 'Tom Long', '1960-05-05'), firstName: 'Tom', lastName: 'Long' },
    { ...person('h2', 'Ann Long', '1961-05-05'), firstName: 'Ann', lastName: 'Long' },
    { ...person('n1', 'No Names', '1960-05-05') },
    { ...person('n2', 'Partner', '1961-05-05') }
  ];
  const relationships = [
    { personA: 'h1', personB: 'h2', anniversary: '1990-12-28' },
    { personA: 'n1', personB: 'n2', anniversary: '1990-12-30' }
  ];
  const rows = celebrationRows({ people, relationships, sunday: '2026-12-27' });
  assert.deepEqual(rows, [
    { date: '2026-12-28', label: 'Dec. 28th', names: [ 'Mo Monday', 'Mae Monday', 'M/M T. Long' ] },
    { date: '2026-12-30', label: 'Dec. 30th', names: [ 'No Names & Partner' ] },
    { date: '2027-01-02', label: 'Jan. 2nd', names: [ 'Sal Saturday' ] }
  ]);
  assert.deepEqual(celebrationRows({ sunday: '2026-12-27' }), []);
});

test('celebrationRows: minors only with the church setting, and never in a couple; hidden and inactive never', () => {
  const people = [
    person('adult', 'Ann Adult', '1980-12-28'),
    person('kid', 'Kid Minor', '2015-12-29'),
    person('hidkid', 'Hid Kid', '2015-12-29', { hiddenFields: [ 'birthday' ] }),
    person('gone', 'Gone Kid', '2015-12-29', { inactiveReason: 'moved' }),
    person('m1', 'Mia Minor', '2009-05-05'),
    person('m2', 'Max Adult', '1970-05-05')
  ];
  const relationships = [ { personA: 'm1', personB: 'm2', anniversary: '2026-12-30' } ];
  const names = options => celebrationRows({ people, relationships, sunday: '2026-12-27', ...options })
    .flatMap(row => row.names);
  assert.deepEqual(names(), [ 'Ann Adult' ]);
  assert.deepEqual(names({ includeMinors: false }), [ 'Ann Adult' ]);
  assert.deepEqual(names({ includeMinors: true }), [ 'Ann Adult', 'Kid Minor' ]);
});

// ---- A blog post as an announcement (LGC-228) ------------------------------

test('sundayOnOrAfter: a Sunday stays, any other day moves forward to the next one', () => {
  assert.equal(sundayOnOrAfter('2026-12-27'), '2026-12-27');
  assert.equal(sundayOnOrAfter('2026-12-28'), '2027-01-03');
  assert.equal(sundayOnOrAfter('2026-12-21'), '2026-12-27');
  assert.equal(sundayOnOrAfter('2026-12-26'), '2026-12-27');
  assert.equal(sundayOnOrAfter('2026-12-31'), '2027-01-03');
  assert.equal(sundayOnOrAfter('2027-01-01'), '2027-01-03');
  assert.equal(sundayOnOrAfter('2028-02-26'), '2028-02-27');
  assert.equal(sundayOnOrAfter('2028-02-28'), '2028-03-05');
  assert.throws(() => sundayOnOrAfter('Dec 28'), /YYYY-MM-DD/);
});

test('postItem: the summary on one line, then the address', () => {
  const url = 'https://church.example.com/blog/weekly-update';
  assert.deepEqual(postItem({ summary: '  Supper moves\nto the hall.  ', url }), {
    text: `Supper moves to the hall.\n${url}`
  });
  assert.equal(POST_SUMMARY_MAX, 300);
  assert.equal(postItem({ summary: 'x'.repeat(300), url }).text.split('\n')[0].length, 300);
  assert.deepEqual(postItem({ summary: 'x'.repeat(301), url }), { error: 'summary-too-long' });
  assert.deepEqual(postItem({ summary: 'x'.repeat(21), url, max: 20 }), { error: 'summary-too-long' });
  assert.deepEqual(postItem({ summary: '', url }), { error: 'no-summary' });
  assert.deepEqual(postItem({ summary: ' \n ', url }), { error: 'no-summary' });
  assert.deepEqual(postItem({ url }), { error: 'no-summary' });
  // A relative path or nothing is never printed.
  assert.deepEqual(postItem({ summary: 'Hi', url: '/blog/weekly-update' }), { error: 'no-url' });
  assert.deepEqual(postItem({ summary: 'Hi' }), { error: 'no-url' });
});

test('appendItem: after what is there, never over it, and the same address once', () => {
  const url = 'https://church.example.com/blog/a.b';
  const item = `Hello.\n${url}`;
  assert.deepEqual(appendItem({ existing: '', item, url }), { text: item, added: true });
  assert.deepEqual(appendItem({ item, url }), { text: item, added: true });
  assert.deepEqual(appendItem({ existing: '  \n', item, url }), { text: item, added: true });
  assert.deepEqual(appendItem({ existing: 'Typed by hand.\n\n- Choir 12/17\n', item, url }), {
    text: `Typed by hand.\n\n- Choir 12/17\n\n${item}`,
    added: true
  });
  // Already there: nothing changes, byte for byte.
  const there = `Typed.\n\n${item}\n`;
  assert.deepEqual(appendItem({ existing: there, item, url }), { text: there, added: false });
  // The dot in an address is a dot, and a longer address is another post.
  assert.equal(appendItem({ existing: 'https://church.example.com/blog/aXb', item, url }).added, true);
  assert.equal(appendItem({ existing: `${url}-two`, item, url }).added, true);
  assert.equal(appendItem({ existing: `${url}/`, item, url }).added, true);
  assert.equal(appendItem({ existing: `See ${url}.`, item, url }).added, false);
  // A second copy later in the box still counts, and trailing blanks and tabs go.
  assert.equal(appendItem({ existing: `${url}-two and ${url}`, item, url }).added, false);
  assert.equal(appendItem({ existing: `Typed.\t\t \n`, item, url }).text, `Typed.\n\n${item}`);
});
