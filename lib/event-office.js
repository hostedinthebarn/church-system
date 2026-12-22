// The office's calendar editor (LGC-118): plain functions for what the page
// sends. Checks a form, turns it into event fields, works out which changes an
// edit makes and which of "this event / this and following / all events" it
// may offer. The module (modules/event-office) does the saving.
const crypto = require('node:crypto');
const { clock, endProblem } = require('./event-series.js');
const { readSlots, slotKey } = require('./event-slots.js');
const { normalizeMoreInfoUrl } = require('./more-info.js');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TITLE_MAX = 200;
const TEXT_MAX = 4000;
const COUNT_MAX = 520;

class FormError extends Error {
  constructor(field, message) {
    super(message);
    this.name = 'invalid';
    this.field = field;
  }
}

function isDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    return false;
  }
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function moreInfo(value) {
  try {
    return normalizeMoreInfoUrl(value);
  } catch (error) {
    throw new FormError('moreInfoUrl', error.message);
  }
}

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function time(value, field) {
  try {
    return clock(value);
  } catch (error) {
    throw new FormError(field, 'Pick a time.');
  }
}

// The form as the page sends it, checked. Throws a FormError naming the field.
// `withRepeat` is false for edits: an existing event's repeat isn't changed here.
function readForm(body, { withRepeat = true } = {}) {
  const form = body && typeof body === 'object' ? body : {};
  const title = text(form.title, TITLE_MAX);
  if (!title) {
    throw new FormError('title', 'Give the event a title.');
  }
  if (!isDate(form.startDate)) {
    throw new FormError('startDate', 'Pick a date.');
  }
  const endDate = form.endDate ? form.endDate : form.startDate;
  if (!isDate(endDate) || endDate < form.startDate) {
    throw new FormError('endDate', 'The last day can\'t be before the first.');
  }
  const allDay = form.allDay === true;
  const out = {
    title,
    startDate: form.startDate,
    endDate,
    allDay,
    startTime: null,
    endTime: null,
    place: text(form.place, TITLE_MAX),
    description: text(form.description, TEXT_MAX),
    // A web address for more detail (LGC-135); '' when there isn't one.
    moreInfoUrl: moreInfo(form.moreInfoUrl),
    publicEvent: form.publicEvent !== false,
    regularService: form.regularService === true,
    // The group the event is for (LGC-123); the module checks it exists.
    forGroup: text(form.forGroup, 60),
    // Ask the group to answer yes or no, and how many (LGC-123).
    rsvp: form.rsvp === true,
    // Sign-up slots (LGC-174); any slot turns RSVP on.
    slots: readSlots(form.slots, () => crypto.randomBytes(8).toString('hex')),
    announceFrom: null
  };
  if (out.slots.length) {
    out.rsvp = true;
  }
  if (!allDay) {
    const start = time(form.startTime, 'startTime');
    const end = time(form.endTime, 'endTime');
    const problem = endProblem({
      startDate: form.startDate,
      endDate,
      dateType: endDate > form.startDate ? 'consecutive' : 'single',
      startTime: start,
      endTime: end
    });
    if (problem) {
      throw new FormError(problem.field, problem.message);
    }
    out.startTime = `${start}:00`;
    out.endTime = `${end}:00`;
  }
  if (form.announceFrom) {
    if (!isDate(form.announceFrom)) {
      throw new FormError('announceFrom', 'Pick a date, or leave it empty.');
    }
    out.announceFrom = form.announceFrom;
  }
  if (!withRepeat) {
    return out;
  }
  const repeat = [ 'weekly', 'nth-weekday' ].includes(form.repeat) ? form.repeat : 'none';
  if (repeat === 'none') {
    out.dateType = endDate > form.startDate ? 'consecutive' : 'single';
    return out;
  }
  if (endDate !== form.startDate) {
    throw new FormError('repeat', 'A repeating event is one day long.');
  }
  out.dateType = 'repeat';
  out.repeatPattern = repeat;
  out.repeatEnds = [ 'never', 'until', 'count' ].includes(form.repeatEnds) ? form.repeatEnds : 'never';
  if (out.repeatEnds === 'until') {
    if (!isDate(form.repeatUntil) || form.repeatUntil < form.startDate) {
      throw new FormError('repeatUntil', 'Pick an end date on or after the first one.');
    }
    out.repeatUntil = form.repeatUntil;
  }
  if (out.repeatEnds === 'count') {
    const count = parseInt(form.repeatCount, 10);
    if (!Number.isInteger(count) || count < 1 || count > COUNT_MAX) {
      throw new FormError('repeatCount', `Between 1 and ${COUNT_MAX} times.`);
    }
    out.repeatCount = count;
  }
  return out;
}

// Comparable form of a stored value: times as HH:MM, empties as ''.
const BOOLEANS = {
  allDay: false,
  regularService: false,
  rsvp: false,
  publicEvent: true
};

function norm(key, value) {
  if (key === 'slots') {
    return slotKey(value);
  }
  if (key in BOOLEANS) {
    return value === undefined || value === null ? BOOLEANS[key] : Boolean(value);
  }
  if (value === undefined || value === null) {
    return '';
  }
  if ((key === 'startTime' || key === 'endTime') && value) {
    return clock(value);
  }
  return value;
}

const EDITABLE = [
  'title', 'startDate', 'endDate', 'allDay', 'startTime', 'endTime', 'place',
  'description', 'moreInfoUrl', 'publicEvent', 'regularService', 'announceFrom', 'forGroup', 'rsvp', 'slots'
];
// Changing any of these can only apply to one occurrence.
const DATE_FIELDS = [ 'startDate', 'endDate', 'allDay' ];

// The fields an edit actually changes on `stored`.
function changesFrom(stored, form) {
  const changes = {};
  for (const key of EDITABLE) {
    if (norm(key, form[key]) !== norm(key, stored[key])) {
      changes[key] = form[key];
    }
  }
  return changes;
}

// What the page may ask about an edit: a one-off has no choice; moving an
// occurrence to another day is "this event" only.
function scopesFor(stored, changes) {
  if (!stored.eventGroupId) {
    return [ 'this' ];
  }
  if (DATE_FIELDS.some(key => key in changes)) {
    return [ 'this' ];
  }
  return [ 'this', 'following', 'all' ];
}

// The day before a date, for ending a series there.
function dayBefore(date) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

module.exports = {
  FormError,
  isDate,
  readForm,
  changesFrom,
  scopesFor,
  dayBefore,
  EDITABLE
};
