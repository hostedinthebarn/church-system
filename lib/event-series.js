// How a stored event becomes a repeat rule and instants (LGC-41). Plain
// functions: the Chicago time rules and repeat expansion live in
// @church-system/calendar-logic, this file only translates the event module's
// fields into what that package takes.
const { localToInstant, expandRule } = require('@church-system/calendar-logic');
const {
  addDays, addMonths, weekdayOf, parseDate
} = require('@church-system/calendar-logic/src/dates.js');

// The time field gives 'HH:MM:SS', 'HH:MM' or '09:00 AM'; calendar-logic wants
// 24-hour 'HH:MM'.
function clock(value) {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?$/.exec(String(value || '').trim());
  if (!m) {
    throw new RangeError(`Bad time "${value}"`);
  }
  let hour = Number(m[1]);
  if (m[3]) {
    const pm = m[3].toLowerCase() === 'pm';
    hour = hour % 12 + (pm ? 12 : 0);
  }
  return `${String(hour).padStart(2, '0')}:${m[2]}`;
}

// Why `value` can't be a calendar date, in words for the person saving, or ''
// when it is one. Only a plain YYYY-MM-DD counts: no timestamp, no guessing.
function dateProblem(value) {
  if (value === undefined || value === null || value === '') {
    return 'is missing';
  }
  try {
    parseDate(value);
    return '';
  } catch {
    return 'is not a real date in the form YYYY-MM-DD';
  }
}

// start/end instants and the minutes between them, for one dated event.
function instants({
  startDate, endDate, allDay, startTime, endTime
}) {
  const lastDate = endDate || startDate;
  if (allDay) {
    const start = localToInstant(startDate, '00:00');
    // 23:59:59 on the last day, as @apostrophecms/event does.
    const end = localToInstant(addDays(lastDate, 1), '00:00') - 1000;
    return {
      start: new Date(start),
      end: new Date(end),
      durationMinutes: 0
    };
  }
  const from = clock(startTime);
  const to = clock(endTime);
  const start = localToInstant(startDate, from);
  const end = localToInstant(lastDate, to);
  return {
    start: new Date(start),
    end: new Date(end),
    durationMinutes: Math.max(0, Math.round((end - start) / 60000))
  };
}

// The one rule for when an event may end (LGC-192), used by every way of
// saving: the office screen, the event module (admin, REST, MCP) and tests.
// Returns { field, message } for the first problem, or null. Anything it can't
// read (a missing date, a bad time) is left to the other checks. All-day
// events have no times, so only a last day before the first can fail them.
function endProblem(piece) {
  const {
    startDate, allDay, startTime, endTime, dateType
  } = piece;
  if (typeof startDate !== 'string') {
    return null;
  }
  const lastDate = dateType === 'consecutive' && piece.endDate ? piece.endDate : startDate;
  if (lastDate < startDate) {
    return {
      field: 'endDate',
      message: 'The last day can\'t be before the first.'
    };
  }
  if (allDay || lastDate !== startDate) {
    return null;
  }
  let from;
  let to;
  try {
    from = clock(startTime);
    to = clock(endTime);
  } catch (error) {
    return null;
  }
  return to <= from
    ? {
      field: 'endTime',
      message: 'The end time must be after the start.'
    }
    : null;
}

// 1st to 4th, and 5th meaning the last: a 5th weekday is always the month's
// last one.
function nthOf(date) {
  const nth = Math.ceil(parseDate(date).d / 7);
  return nth === 5 ? -1 : nth;
}

// The repeat rule an event stores, from its fields. `pattern` is 'weekly' or
// 'nth-weekday'; the nth and weekday of a monthly rule come from the start
// date (a first-Sunday event starting on a first Sunday).
function ruleFor(piece) {
  const rule = {
    freq: piece.repeatPattern === 'nth-weekday' ? 'monthly' : 'weekly',
    start: piece.startDate,
    time: clock(piece.startTime),
    durationMinutes: instants({
      ...piece,
      endDate: piece.startDate
    }).durationMinutes
  };
  if (rule.freq === 'monthly') {
    rule.nth = nthOf(piece.startDate);
    rule.weekday = weekdayOf(piece.startDate);
  }
  if (piece.repeatEnds === 'until' && piece.repeatUntil) {
    rule.until = piece.repeatUntil;
  }
  return rule;
}

// The occurrence dates a freshly saved series starts with, first one included.
// Open-ended series are filled `months` ahead of `today`; the nightly job
// keeps them there. A count is the total number of occurrences.
function firstOccurrences(piece, today, months = 12) {
  const rule = ruleFor(piece);
  if (piece.repeatEnds === 'never') {
    const through = addMonths(today, months);
    return expandRule(rule, through);
  }
  if (piece.repeatEnds === 'until') {
    return expandRule(rule, rule.until);
  }
  // A count is bounded: no pattern needs more than 53 weeks a year, and 520
  // occurrences (ten years of weekly events) is the ceiling.
  const count = Math.min(Math.max(parseInt(piece.repeatCount, 10) || 1, 1), 520);
  const step = rule.freq === 'weekly' ? 7 : 31;
  return expandRule(rule, addDays(rule.start, step * count)).slice(0, count);
}

module.exports = {
  clock,
  instants,
  endProblem,
  nthOf,
  dateProblem,
  ruleFor,
  firstOccurrences
};
