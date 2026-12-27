// The standard Events block (LGC-141): the date and time helpers it needs, with
// the church's time zone always passed in from the site config
// (sites/<name>/config.js), never written here.
const { addDays } = require('@church-system/calendar-logic/src/dates.js');

// Today's date (YYYY-MM-DD) as it is in `timeZone`, not in UTC: at 7pm Central
// it is already tomorrow in UTC.
function todayIn(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
}

// The last date an upcoming list reaches.
function windowEnd(today, daysAhead) {
  return addDays(today, daysAhead);
}

// "Sunday, December 6, 2026, 10:00 AM – 11:00 AM", in the church's zone.
function whenText(piece, locale, timeZone) {
  const day = new Intl.DateTimeFormat(locale, {
    timeZone,
    dateStyle: 'full'
  });
  const time = new Intl.DateTimeFormat(locale, {
    timeZone,
    timeStyle: 'short'
  });
  if (piece.allDay) {
    return day.format(piece.start);
  }
  return `${day.format(piece.start)}, ${time.format(piece.start)} – ${time.format(piece.end)}`;
}

// The weekday, day and month shown on a date tile.
function dateParts(piece, locale, timeZone) {
  const part = options => new Intl.DateTimeFormat(locale, {
    ...options,
    timeZone
  }).format(piece.start);
  return {
    weekday: part({ weekday: 'short' }),
    day: part({ day: 'numeric' }),
    month: part({ month: 'short' })
  };
}

// The Mongo conditions for "events this block may show", public only. The
// block's one gate: a template never decides who may see an event.
function blockCriteria({ today, daysAhead, group, includeRegular, includeCancelled }) {
  const and = [
    { publicEvent: { $ne: false } },
    { endDate: { $gte: today } },
    { startDate: { $lte: windowEnd(today, daysAhead) } }
  ];
  if (group) {
    and.push({ forGroup: group });
  }
  if (!includeCancelled) {
    and.push({ status: { $ne: 'cancelled' } });
  }
  // A regular service is left out unless asked for, but a cancelled or changed
  // occurrence of one still shows (people need to hear the class is off).
  if (!includeRegular) {
    and.push({
      $or: [
        { regularService: { $ne: true } },
        { status: { $in: includeCancelled ? [ 'cancelled', 'changed', 'postponed' ] : [ 'changed', 'postponed' ] } }
      ]
    });
  }
  // A regular service has no announce-from date, so the rule skips it.
  and.push({
    $or: [
      { regularService: true },
      { announceFrom: null },
      { announceFrom: '' },
      { announceFrom: { $lte: today } }
    ]
  });
  return { $and: and };
}

module.exports = {
  todayIn,
  windowEnd,
  whenText,
  dateParts,
  blockCriteria
};
