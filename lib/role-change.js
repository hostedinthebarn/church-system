// The office's email about a change a member-editor or group leader made to an
// event (LGC-173), as plain functions. The module (modules/church-roles)
// collects the changes, sends the mail and writes the audit entries.

// What each stored field is called to the reader.
const LABELS = {
  title: 'Title',
  startDate: 'First day',
  endDate: 'Last day',
  startTime: 'Start',
  endTime: 'End',
  allDay: 'All day',
  place: 'Place',
  description: 'Description',
  publicEvent: 'Open to the public',
  announceFrom: 'Announce from',
  forGroup: 'For group',
  rsvp: 'Asks for an RSVP',
  status: 'Status'
};
// Not worth a line in an email: the audit trail has them.
const QUIET = new Set([ 'slug', 'start', 'end', 'visibility', 'seriesRule', 'ruleDate', 'seriesException', 'contactName' ]);

function shown(value, groupNames) {
  if (value === null || value === undefined || value === '') {
    return '(empty)';
  }
  if (typeof value === 'boolean') {
    return value ? 'yes' : 'no';
  }
  if (typeof value === 'object') {
    return JSON.stringify(value).slice(0, 120);
  }
  const text = String(value);
  return (groupNames && groupNames.get(text)) || text.slice(0, 200);
}

// One line per field that changed, "Place: Hall → Chapel".
function lines(changes, groupNames) {
  return changes
    .filter(change => LABELS[change.field] && !QUIET.has(change.field))
    .map(change => `${LABELS[change.field]}: ${shown(change.old, groupNames)} → ${shown(change.new, groupNames)}`);
}

// One email for what one person did in one go. `entries` are
// { action: 'create' | 'update' | 'cancel', title, startDate, changes } for each
// occurrence touched (a repeating event is several). Returns
// { what, title, count, lines }.
function summarize(entries, groupNames) {
  const first = entries[0];
  const action = entries.some(entry => entry.action === 'cancel')
    ? 'cancel'
    : entries.every(entry => entry.action === 'create') ? 'create' : 'update';
  const seen = new Set();
  const out = [];
  for (const line of entries.flatMap(entry => lines(entry.changes || [], groupNames))) {
    if (!seen.has(line)) {
      seen.add(line);
      out.push(line);
    }
  }
  return {
    action,
    title: first.title,
    startDate: first.startDate,
    count: entries.length,
    lines: out.slice(0, 20)
  };
}

module.exports = {
  LABELS,
  lines,
  summarize
};
