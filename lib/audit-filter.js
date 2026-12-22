// The office-wide audit page (LGC-95): reading the filters from the query
// string and turning them into a MongoDB criteria for `churchAudit`. Pure
// functions, so they are tested without a database.

const PAGE_SIZE = 50;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value) {
  if (typeof value !== 'string' || !DATE.test(value)) {
    return '';
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : '';
}

// What was asked for, cleaned. Anything unreadable is simply "not filtered".
function parseAuditQuery(query = {}) {
  const text = value => (typeof value === 'string' ? value.trim().slice(0, 100) : '');
  const page = Number.parseInt(query.page, 10);
  return {
    who: text(query.who),
    by: text(query.by),
    from: validDate(query.from),
    to: validDate(query.to),
    page: Number.isInteger(page) && page > 0 ? Math.min(page, 100000) : 1
  };
}

// The offset of `timeZone` from UTC at `date`, in milliseconds.
function zoneOffset(date, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).formatToParts(date).map(part => [ part.type, part.value ]));
  const asUtc = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour), Number(parts.minute), Number(parts.second)
  );
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

// The instant a calendar day (YYYY-MM-DD) begins in `timeZone`.
function dayStart(iso, timeZone) {
  const utcMidnight = new Date(`${iso}T00:00:00Z`);
  let guess = new Date(utcMidnight.getTime() - zoneOffset(utcMidnight, timeZone));
  // A second pass settles days that cross a daylight-saving change.
  guess = new Date(utcMidnight.getTime() - zoneOffset(guess, timeZone));
  return guess;
}

function nextDay(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// `people` are the ids of the person and household records whose title matches
// the "who" filter, found by the caller.
function auditCriteria(filters, { timeZone, matchedIds = [] } = {}) {
  const criteria = {};
  if (filters.who) {
    criteria.$or = [
      { recordId: { $in: matchedIds } },
      { personIds: { $in: matchedIds } },
      {
        recordTitle: {
          $regex: escapeRegExp(filters.who),
          $options: 'i'
        }
      }
    ];
  }
  if (filters.by) {
    criteria['by._id'] = filters.by;
  }
  if (filters.from || filters.to) {
    criteria.at = {};
    if (filters.from) {
      criteria.at.$gte = dayStart(filters.from, timeZone);
    }
    if (filters.to) {
      // "To" is the whole of that day.
      criteria.at.$lt = dayStart(nextDay(filters.to), timeZone);
    }
  }
  return criteria;
}

module.exports = {
  PAGE_SIZE,
  auditCriteria,
  dayStart,
  escapeRegExp,
  parseAuditQuery
};
