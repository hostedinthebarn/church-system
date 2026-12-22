// The office calendar editor's checks (LGC-118): the form, what an edit
// changes, and which of "this / following / all" it may offer.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  readForm, changesFrom, scopesFor, dayBefore, isDate
} = require('../lib/event-office.js');

const base = {
  title: 'Choir practice',
  startDate: '2026-12-10',
  allDay: false,
  startTime: '18:00',
  endTime: '19:00',
  place: 'Auditorium',
  publicEvent: true
};

test('a one-off event becomes single, with seconds on the times', () => {
  const out = readForm(base);
  assert.equal(out.dateType, 'single');
  assert.equal(out.endDate, '2026-12-10');
  assert.equal(out.startTime, '18:00:00');
  assert.equal(out.endTime, '19:00:00');
  assert.equal(out.publicEvent, true);
  assert.equal(out.announceFrom, null);
});

test('several days make a consecutive event; all day drops the times', () => {
  const out = readForm({
    ...base,
    endDate: '2026-12-12',
    allDay: true
  });
  assert.equal(out.dateType, 'consecutive');
  assert.equal(out.startTime, null);
  assert.equal(out.endTime, null);
});

test('the repeat choices become the event module\'s repeat fields', () => {
  const weekly = readForm({
    ...base,
    repeat: 'weekly',
    repeatEnds: 'count',
    repeatCount: '6'
  });
  assert.equal(weekly.dateType, 'repeat');
  assert.equal(weekly.repeatPattern, 'weekly');
  assert.equal(weekly.repeatCount, 6);
  const monthly = readForm({
    ...base,
    repeat: 'nth-weekday',
    repeatEnds: 'until',
    repeatUntil: '2027-06-30'
  });
  assert.equal(monthly.repeatPattern, 'nth-weekday');
  assert.equal(monthly.repeatUntil, '2027-06-30');
  assert.equal(readForm({
    ...base,
    repeat: 'bogus'
  }).dateType, 'single');
});

test('bad input names the field', () => {
  const field = body => {
    try {
      readForm(body);
    } catch (error) {
      assert.equal(error.name, 'invalid');
      return error.field;
    }
    return null;
  };
  assert.equal(field({
    ...base,
    title: '  '
  }), 'title');
  assert.equal(field({
    ...base,
    startDate: '2026-02-30'
  }), 'startDate');
  assert.equal(field({
    ...base,
    endTime: '17:00'
  }), 'endTime');
  assert.equal(field({
    ...base,
    endDate: '2026-12-09'
  }), 'endDate');
  assert.equal(field({
    ...base,
    startTime: 'noon'
  }), 'startTime');
  assert.equal(field({
    ...base,
    repeat: 'weekly',
    endDate: '2026-12-11'
  }), 'repeat');
  assert.equal(field({
    ...base,
    repeat: 'weekly',
    repeatEnds: 'count',
    repeatCount: '0'
  }), 'repeatCount');
  assert.equal(field({
    ...base,
    repeat: 'weekly',
    repeatEnds: 'until',
    repeatUntil: '2026-12-01'
  }), 'repeatUntil');
  assert.equal(field({
    ...base,
    announceFrom: 'soon'
  }), 'announceFrom');
  assert.equal(field(null), 'title');
});

const stored = {
  eventGroupId: 'g1',
  title: 'Choir practice',
  startDate: '2026-12-17',
  endDate: '2026-12-17',
  startTime: '18:00:00',
  endTime: '19:00:00',
  place: 'Auditorium',
  description: '',
  announceFrom: null
  // allDay, publicEvent and regularService left unset, as older records are
};

test('only real changes count: unset yes/no fields and seconds don\'t', () => {
  const form = readForm({
    ...base,
    startDate: '2026-12-17'
  }, { withRepeat: false });
  assert.deepEqual(changesFrom(stored, form), {});
  const later = readForm({
    ...base,
    startDate: '2026-12-17',
    startTime: '18:30'
  }, { withRepeat: false });
  assert.deepEqual(changesFrom(stored, later), { startTime: '18:30:00' });
});

test('a time change offers all three; a date change or a one-off only "this"', () => {
  assert.deepEqual(scopesFor(stored, { startTime: '18:30:00' }), [ 'this', 'following', 'all' ]);
  assert.deepEqual(scopesFor(stored, { startDate: '2026-12-18' }), [ 'this' ]);
  assert.deepEqual(scopesFor(stored, { allDay: true }), [ 'this' ]);
  assert.deepEqual(scopesFor({
    ...stored,
    eventGroupId: null
  }, { title: 'X' }), [ 'this' ]);
});

test('dates', () => {
  assert.equal(dayBefore('2027-01-01'), '2026-12-31');
  assert.equal(dayBefore('2028-03-01'), '2028-02-29');
  assert.equal(isDate('2026-12-07'), true);
  assert.equal(isDate('2026-13-01'), false);
  assert.equal(isDate(20261207), false);
});

test('the office form keeps a good more-information link and refuses a bad one (LGC-135)', () => {
  assert.equal(readForm({
    ...base,
    moreInfoUrl: ' https://example.com/retreat '
  }).moreInfoUrl, 'https://example.com/retreat');
  assert.equal(readForm(base).moreInfoUrl, '');
  assert.throws(() => readForm({
    ...base,
    moreInfoUrl: 'javascript:alert(1)'
  }), err => err.name === 'invalid' && err.field === 'moreInfoUrl');
  assert.deepEqual(changesFrom({
    ...readForm(base),
    moreInfoUrl: ''
  }, {
    ...readForm(base),
    moreInfoUrl: 'https://example.com/x'
  }), { moreInfoUrl: 'https://example.com/x' });
});
