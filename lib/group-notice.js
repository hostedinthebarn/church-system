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
    url: url || '',
    cancelled: event.status === 'cancelled'
  };
}

// The email for one person. `t(key, data)` is the i18n lookup; the wording
// lives in the church namespace (groupNotice*).
function message(person, data, t) {
  const lines = [ data.cancelled ? t('church:groupNoticeCancelledLine', data) : null, data.title, data.when ];
  if (data.place) {
    lines.push(data.place);
  }
  if (data.description) {
    lines.push('', data.description);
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

module.exports = {
  recipientsOf,
  noticeData,
  message
};
