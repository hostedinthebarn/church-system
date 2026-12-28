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

// ---------- the directory (LGC-208, part 3) ----------

// Lower-case, without accents, so "jose" finds "José".
function fold(text) {
  return String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const personName = person => `${person.preferredName || person.firstName} ${person.lastName}`.trim();

// The directory as Claude sees it, from the records the church keeps: each
// household that has people in it, with their names and what each serves in.
// Names and serving roles only. Nothing else is taken from a record, so
// nothing else can leave: no address, phone, email or date of birth. Whoever
// is given here must already be the directory's own listing (active, not a
// visitor, in a household that has not left the directory).
function directoryRows({
  people, households, roles, groups
}) {
  const membersOf = new Map(
    groups.map(group => [ group._id, new Set(group.membersIds || []) ])
  );
  const rolesOf = personId => roles
    .filter(role => membersOf.get((role.groupIds || [])[0])?.has(personId))
    .sort((a, b) => (a.order - b.order) || a.title.localeCompare(b.title))
    .map(role => role.title);
  return households
    .map(household => ({
      household: household.title,
      people: people
        .filter(member => (member.householdIds || [])[0] === household._id)
        .sort((a, b) => a.lastName.localeCompare(b.lastName) ||
          a.firstName.localeCompare(b.firstName))
        .map(member => ({
          name: personName(member),
          servingRoles: rolesOf(member._id)
        }))
    }))
    .filter(row => row.people.length)
    .sort((a, b) => a.household.localeCompare(b.household));
}

// The rows where every word of the query is in the household, a name or a role.
function searchRows(rows, query) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    const haystack = fold([ row.household, ...row.people.flatMap(item => [ item.name, ...item.servingRoles ]) ].join(' '));
    return terms.every(term => haystack.includes(term));
  });
}

module.exports = {
  directoryRows,
  fold,
  searchRows,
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
