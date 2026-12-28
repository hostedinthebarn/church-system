// What the church's MCP tools (modules/church-mcp, LGC-208) need that isn't
// Apostrophe: plain functions, so the rules are tested without a database.
const crypto = require('node:crypto');
const { timeZone: churchZone } = require('./time-zone.js');

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// A real calendar date written YYYY-MM-DD.
function validDate(value) {
  if (typeof value !== 'string' || !DATE.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// The month after `now`, as YYYY-MM, on the church's calendar.
function nextMonth(now = new Date(), timeZone = churchZone()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit'
  }).formatToParts(now);
  const year = Number(parts.find(part => part.type === 'year').value);
  const month = Number(parts.find(part => part.type === 'month').value);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}

function clip(value, max) {
  return typeof value === 'string' && value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

// What a tool call is recorded by: a hash, so the trail shows the same call
// twice without keeping what was asked (a name typed into a search, say).
// Keys are sorted, so the same arguments hash the same however they arrived.
function argsHash(args) {
  const sorted = value => {
    if (Array.isArray(value)) {
      return value.map(sorted);
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.keys(value).sort().map(key => [ key, sorted(value[key]) ])
      );
    }
    return value;
  };
  return crypto.createHash('sha256').update(JSON.stringify(sorted(args || {}))).digest('hex');
}

// The event fields Claude reads, as the old tool gave them.
const EVENT_FIELDS = [
  'title', 'description', 'startDate', 'allDay', 'startTime', 'endTime', 'place',
  'status', 'publicEvent', 'regularService', 'announceFrom', 'notifyFacebook'
];
const DESCRIPTION_CLIP = 200;

function eventSummary(doc, { long = false } = {}) {
  const out = { aposDocId: doc.aposDocId };
  for (const name of EVENT_FIELDS) {
    out[name] = name === 'description' && !long ? clip(doc[name], DESCRIPTION_CLIP) : doc[name];
  }
  out.partOfSeries = Boolean(doc.eventGroupId);
  out.aposMode = doc.aposMode;
  return out;
}

// The fields that make an event a series or a run of days. From here an event is
// one day and stays one occurrence: the series is the office's, in the site's
// own editor (ADR 0004).
const SERIES_FIELDS = [ 'dateType', 'endDate', 'repeatPattern', 'repeatEnds', 'repeatCount', 'repeatUntil' ];

// Why a save made through MCP may not go ahead, or null. `stored` is the saved
// draft (null for a new event), `doc` what is being saved, `seriesScope` what
// the request said about the rest of the series.
function seriesRefusal({
  stored, doc, seriesScope
}) {
  if (seriesScope === 'following') {
    return 'Only one occurrence can be changed from here. To change all the dates after one, ask the office to use the site\'s own event editor.';
  }
  if (!stored) {
    return (doc.dateType ?? 'single') === 'single'
      ? null
      : 'Only a single-day event can be added from here. A repeating or several-day event is made in the site\'s own event editor.';
  }
  const changed = SERIES_FIELDS.some(key => (stored[key] ?? '') !== (doc[key] ?? ''));
  return changed
    ? 'The dates of a series or a several-day event can\'t be changed from here. Ask the office to use the site\'s own event editor.'
    : null;
}

module.exports = {
  EVENT_FIELDS,
  SERIES_FIELDS,
  argsHash,
  clip,
  eventSummary,
  MONTH,
  nextMonth,
  seriesRefusal,
  validDate
};
