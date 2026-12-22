// Emailing a group about one of its events (LGC-123): plain functions for who
// gets the email and what it says. The module (modules/event-office) loads the
// people, sends through the mailer and keeps the log.
//
// Who: the group's members who are listed (not inactive), adults (the same
// rule as the roster email: a minor is never emailed directly) and have an
// address. The mailer's allowlist still decides who really receives it.
const rules = require('./rules.js');

// `people` are the group's member records. Returns { to, skipped } where `to`
// is the people to email, one per address, and `skipped` counts the rest by
// reason.
function recipientsOf(people, today = rules.todayIso()) {
  const to = [];
  const seen = new Set();
  const skipped = {
    noEmail: 0,
    minor: 0,
    inactive: 0
  };
  for (const person of people || []) {
    if (!person || person.archived) {
      continue;
    }
    if (rules.isInactive(person)) {
      skipped.inactive++;
      continue;
    }
    if (rules.isMinor(person.dateOfBirth, today)) {
      skipped.minor++;
      continue;
    }
    const email = String(person.email || '').trim().toLowerCase();
    if (!email) {
      skipped.noEmail++;
      continue;
    }
    if (seen.has(email)) {
      continue;
    }
    seen.add(email);
    to.push(person);
  }
  return {
    to,
    skipped
  };
}

// The facts the email's wording is filled from. `when` is already in words.
function noticeData({
  event, group, site, when, url
}) {
  return {
    title: event.title,
    group: group.title,
    site,
    when,
    place: event.place || '',
    description: event.description || '',
    moreInfoUrl: event.moreInfoUrl || '',
    url: url || '',
    cancelled: event.status === 'cancelled'
  };
}

// The email for one person. `t(key, data)` is the i18n lookup; the wording
// lives in the church namespace (groupNotice*). `rsvpUrl` is the person's own
// answer link when the event asks for RSVPs.
function message(person, data, t, rsvpUrl = '') {
  const lines = [ data.cancelled ? t('church:groupNoticeCancelledLine', data) : null, data.title, data.when ];
  if (data.place) {
    lines.push(data.place);
  }
  if (data.description) {
    lines.push('', data.description);
  }
  if (data.moreInfoUrl) {
    lines.push('', t('church:groupNoticeMoreInfo', { url: data.moreInfoUrl }));
  }
  if (rsvpUrl && !data.cancelled) {
    lines.push('', t('church:groupNoticeRsvp', { url: rsvpUrl }));
  }
  if (data.url) {
    lines.push('', t('church:groupNoticeDetails', data));
  }
  lines.push('', t('church:groupNoticeFooter', data));
  return {
    to: person.email,
    subject: t(data.cancelled ? 'church:groupNoticeSubjectCancelled' : 'church:groupNoticeSubject', data),
    text: [ t('church:groupNoticeHello', { name: person.preferredName || person.firstName || '' }), '', ...lines.filter(line => line !== null) ].join('\n')
  };
}

const PARTY_MAX = 20;
const NOTE_MAX = 500;

// An RSVP as the answer page sends it, checked. Returns { answer, count, note }
// or throws an Error with `field`.
function readRsvp(body) {
  const form = body && typeof body === 'object' ? body : {};
  const answer = [ 'yes', 'no' ].includes(form.answer) ? form.answer : null;
  const fail = (field, text) => Object.assign(new Error(text), {
    name: 'invalid',
    field
  });
  if (!answer) {
    throw fail('answer', 'Choose yes or no.');
  }
  let count = 0;
  if (answer === 'yes') {
    count = parseInt(form.count, 10);
    if (!Number.isInteger(count) || count < 1 || count > PARTY_MAX) {
      throw fail('count', `Between 1 and ${PARTY_MAX}.`);
    }
  }
  const note = typeof form.note === 'string' ? form.note.trim().slice(0, NOTE_MAX) : '';
  return {
    answer,
    count,
    note
  };
}

// The organiser's view of one event's RSVP rows: totals and a list, coming
// first, then can't come, then not answered, each by name.
function summarize(rows) {
  const out = {
    coming: 0,
    people: 0,
    notComing: 0,
    waiting: 0,
    list: []
  };
  const order = {
    yes: 0,
    no: 1,
    none: 2
  };
  for (const row of rows || []) {
    const answer = row.answer || 'none';
    if (answer === 'yes') {
      out.coming++;
      out.people += row.count || 1;
    } else if (answer === 'no') {
      out.notComing++;
    } else {
      out.waiting++;
    }
    out.list.push({
      name: row.name || '',
      answer,
      count: answer === 'yes' ? row.count || 1 : 0,
      note: row.note || '',
      at: row.answeredAt || null
    });
  }
  out.list.sort((a, b) => order[a.answer] - order[b.answer] || a.name.localeCompare(b.name));
  return out;
}

module.exports = {
  PARTY_MAX,
  NOTE_MAX,
  readRsvp,
  summarize,
  recipientsOf,
  noticeData,
  message
};
