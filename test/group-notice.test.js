// Emailing a group about its event (LGC-123): who gets it and what it says.
const test = require('node:test');
const assert = require('node:assert/strict');
const { recipientsOf, noticeData, message } = require('../lib/group-notice.js');
const { readForm, changesFrom } = require('../lib/event-office.js');

const TODAY = '2026-12-08';
const adult = (key, extra) => ({
  _id: key,
  firstName: key,
  dateOfBirth: '1970-01-01',
  status: 'member',
  email: `${key}@example.com`,
  ...extra
});

test('adults with an address get it, once per address', () => {
  const { to, skipped } = recipientsOf([
    adult('sam'),
    adult('eli', { email: 'SAM@example.com ' }),
    adult('pat', { email: '' }),
    adult('teen', { dateOfBirth: '2014-05-01' }),
    adult('nodob', { dateOfBirth: '' }),
    adult('gone', { archived: true }),
    null
  ], TODAY);
  assert.deepEqual(to.map(p => p._id), [ 'sam' ]);
  assert.equal(skipped.noEmail, 1);
  // No date of birth counts as a minor: the safe side, as the roster email.
  assert.equal(skipped.minor, 2);
});

test('inactive members are not emailed', () => {
  const { to, skipped } = recipientsOf([ adult('ina', { inactiveReason: 'moved' }) ], TODAY);
  assert.equal(to.length, 0);
  assert.equal(skipped.inactive, 1);
});

const t = (key, data) => `${key.replace('church:', '')}|${JSON.stringify(data)}`;

test('the email names the event, the time, the place and the link', () => {
  const data = noticeData({
    event: {
      title: 'Men\'s breakfast',
      place: 'Fellowship hall',
      description: 'Bring a friend.',
      status: 'scheduled'
    },
    group: { title: 'Men\'s class' },
    site: 'Demo Church',
    when: 'Saturday, December 12, 2026, 7:00 AM – 8:30 AM',
    url: 'https://example.org/events/mens-breakfast'
  });
  const mail = message(adult('sam', { preferredName: 'Sammy' }), data, t);
  assert.equal(mail.to, 'sam@example.com');
  assert.match(mail.subject, /^groupNoticeSubject\|/);
  assert.match(mail.text, /groupNoticeHello\|\{"name":"Sammy"\}/);
  for (const part of [ 'Men\'s breakfast', 'Fellowship hall', 'Bring a friend.', 'groupNoticeDetails', 'groupNoticeFooter' ]) {
    assert.ok(mail.text.includes(part), part);
  }
  assert.ok(!mail.text.includes('groupNoticeCancelledLine'));
});

test('a cancelled event says so first, in the subject too', () => {
  const data = noticeData({
    event: {
      title: 'Men\'s breakfast',
      status: 'cancelled'
    },
    group: { title: 'Men\'s class' },
    site: 'Demo Church',
    when: 'Saturday',
    url: ''
  });
  const mail = message(adult('sam'), data, t);
  assert.match(mail.subject, /^groupNoticeSubjectCancelled\|/);
  assert.ok(mail.text.split('\n')[2].startsWith('groupNoticeCancelledLine'));
  assert.ok(!mail.text.includes('groupNoticeDetails'));
});

test('the office form carries the group, and changing it is an edit', () => {
  const form = readForm({
    title: 'Men\'s breakfast',
    startDate: '2026-12-12',
    startTime: '07:00',
    endTime: '08:30',
    forGroup: 'g1'
  });
  assert.equal(form.forGroup, 'g1');
  assert.deepEqual(changesFrom({ ...form, forGroup: '' }, form), { forGroup: 'g1' });
  assert.equal(readForm({
    title: 'x',
    startDate: '2026-12-12',
    allDay: true
  }).forGroup, '');
});

const { readRsvp, summarize } = require('../lib/group-notice.js');

test('an RSVP: yes needs a party size, no doesn\'t', () => {
  assert.deepEqual(readRsvp({
    answer: 'yes',
    count: '3',
    note: ' No nuts, please. '
  }), {
    answer: 'yes',
    count: 3,
    note: 'No nuts, please.'
  });
  assert.deepEqual(readRsvp({
    answer: 'no',
    count: 'abc'
  }), {
    answer: 'no',
    count: 0,
    note: ''
  });
  assert.throws(() => readRsvp({ answer: 'maybe' }), { field: 'answer' });
  assert.throws(() => readRsvp({
    answer: 'yes',
    count: '0'
  }), { field: 'count' });
  assert.throws(() => readRsvp({
    answer: 'yes',
    count: '21'
  }), { field: 'count' });
  assert.equal(readRsvp({
    answer: 'no',
    note: 'x'.repeat(900)
  }).note.length, 500);
});

test('the organiser\'s totals count people, not replies', () => {
  const out = summarize([
    {
      name: 'Pat',
      answer: null
    },
    {
      name: 'Sam',
      answer: 'yes',
      count: 3,
      note: 'Bringing biscuits'
    },
    {
      name: 'Eli',
      answer: 'no'
    },
    {
      name: 'Al',
      answer: 'yes',
      count: 1
    }
  ]);
  assert.equal(out.people, 4);
  assert.equal(out.coming, 2);
  assert.equal(out.notComing, 1);
  assert.equal(out.waiting, 1);
  assert.deepEqual(out.list.map(row => row.name), [ 'Al', 'Sam', 'Eli', 'Pat' ]);
  assert.equal(out.list[1].note, 'Bringing biscuits');
});

test('the RSVP link goes in the email, but not for a cancelled event', () => {
  const data = noticeData({
    event: {
      title: 'Breakfast',
      status: 'scheduled'
    },
    group: { title: 'Men\'s class' },
    site: 'Demo',
    when: 'Sat',
    url: ''
  });
  assert.ok(message(adult('sam'), data, t, 'https://example.org/rsvp/abc').text.includes('groupNoticeRsvp|{"url":"https://example.org/rsvp/abc"}'));
  assert.ok(!message(adult('sam'), data, t).text.includes('groupNoticeRsvp'));
  assert.ok(!message(adult('sam'), {
    ...data,
    cancelled: true
  }, t, 'https://example.org/rsvp/abc').text.includes('groupNoticeRsvp'));
});

test('the email carries the more-information link when there is one (LGC-135)', () => {
  const event = {
    title: 'Retreat',
    place: 'Camp',
    description: 'Two nights.',
    moreInfoUrl: 'https://example.com/retreat',
    status: 'scheduled'
  };
  const args = {
    group: { title: 'Youth' },
    site: 'Demo Church',
    when: 'Friday',
    url: 'https://example.org/events/retreat'
  };
  const mail = message(adult('sam'), noticeData({
    event,
    ...args
  }), t);
  assert.ok(mail.text.includes('groupNoticeMoreInfo|{"url":"https://example.com/retreat"}'), mail.text);
  const none = message(adult('sam'), noticeData({
    event: {
      ...event,
      moreInfoUrl: ''
    },
    ...args
  }), t);
  assert.ok(!none.text.includes('groupNoticeMoreInfo'));
});
