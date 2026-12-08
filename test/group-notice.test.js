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
