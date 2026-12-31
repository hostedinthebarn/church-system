// Fills the bulletin from the church's records. Pure: the caller passes in
// plain data and gets plain data back.
import { bulletinEvents, timeZone } from '@church-system/calendar-logic';
import { SERVING_ROLES } from './sections.js';

// ---- Dates -----------------------------------------------------------------

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(date) {
  const m = DATE_RE.exec(date || '');
  if (!m) {
    throw new RangeError(`Date must be YYYY-MM-DD, got ${JSON.stringify(date)}`);
  }
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

export function addDaysIso(date, n) {
  const { y, m, d } = parts(date);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function weekdayIndex(date) {
  const { y, m, d } = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isSunday(date) {
  return weekdayIndex(date) === 0;
}

// The Sunday on or after a date: the bulletin a blog post's update goes in
// (LGC-228). A Sunday is its own answer.
export function sundayOnOrAfter(date) {
  return addDaysIso(date, (7 - weekdayIndex(date)) % 7);
}

// "Sunday, November 15, 2026"
export function longDate(date) {
  const { y, m, d } = parts(date);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

// "Sun, Nov 22 at 6:30 pm" in the church's time zone.
export function whenText(instant) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone(), weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true
  });
  const p = Object.fromEntries(f.formatToParts(new Date(instant)).map(x => [ x.type, x.value ]));
  const time = p.minute === '00' ? `${p.hour} ${p.dayPeriod.toLowerCase()}` : `${p.hour}:${p.minute} ${p.dayPeriod.toLowerCase()}`;
  return `${p.weekday}, ${p.month} ${p.day} at ${time}`;
}

// An all-day event has no time to print: "Sat, Dec 19", or "Sat, Dec 19 to
// Mon, Dec 21" when it runs over several days.
export function daysText(startDate, endDate) {
  const day = date => {
    const { y, m, d } = parts(date);
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric'
    }).format(new Date(Date.UTC(y, m - 1, d)));
  };
  return endDate && endDate > startDate ? `${day(startDate)} to ${day(endDate)}` : day(startDate);
}

// ---- Typed text ------------------------------------------------------------

// What the office types: blank-line separated paragraphs, and lines starting
// with "- " are a list. Nothing else is interpreted.
export function textToBlocks(text) {
  const blocks = [];
  let paragraph = [];
  let list = [];
  const flush = () => {
    if (paragraph.length) {
      blocks.push({ type: 'text', text: paragraph.join('\n') });
      paragraph = [];
    }
    if (list.length) {
      blocks.push({ type: 'list', items: list });
      list = [];
    }
  };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flush();
    } else if (/^[-*] /.test(line)) {
      if (paragraph.length) {
        flush();
      }
      list.push(line.slice(2).trim());
    } else {
      if (list.length) {
        flush();
      }
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}

// ---- A blog post as an announcement ----------------------------------------

// What a post's summary may be, when the post's own field doesn't say.
export const POST_SUMMARY_MAX = 300;

// The item "Fill the bulletin box" adds from a published post (LGC-228): the
// post's summary on one line, then the post's web address. `url` must be
// absolute: a printed relative path is no use to a reader. Returns
// `{ text }`, or `{ error }` with one of `no-summary`, `summary-too-long`
// or `no-url`, for the caller to say in the church's words.
export function postItem({ summary, url, max = POST_SUMMARY_MAX }) {
  const line = String(summary || '').replace(/\s+/g, ' ').trim();
  if (!line) {
    return { error: 'no-summary' };
  }
  if (line.length > max) {
    return { error: 'summary-too-long' };
  }
  if (!/^https?:\/\/\S+$/.test(url || '')) {
    return { error: 'no-url' };
  }
  return { text: `${line}\n${url}` };
}

// Adds an item after what the box already holds, never over it, separated by
// a blank line. The same address twice writes nothing: `added` is false and
// the text comes back as it was.
export function appendItem({ existing, item, url }) {
  const have = String(existing ?? '');
  // An address that is only the start of a longer one doesn't count.
  for (let at = have.indexOf(url); at !== -1; at = have.indexOf(url, at + 1)) {
    if (!/[\w%~/-]/.test(have.charAt(at + url.length))) {
      return { text: have, added: false };
    }
  }
  const kept = have.trimEnd();
  return { text: kept ? `${kept}\n\n${item}` : item, added: true };
}

// ---- Roster ----------------------------------------------------------------

// `assignments` are roster-logic's: [{ role, date, slot, person }] with
// person an id or null; `names` maps an id to the name to print. A monthly
// role has date null and covers every Sunday. A slot nobody holds is null in
// the row's names: the screen says "unfilled"; nobody is ever invented.
export function fillServing({ assignments = [], names = {}, sunday, roles = SERVING_ROLES }) {
  const groups = [];
  let unfilled = 0;
  const unfilledByDate = {};
  for (const [ index, date ] of [ sunday, addDaysIso(sunday, 7) ].entries()) {
    const rows = roles.map(role => {
      const mine = assignments
        .filter(a => a.role === role.role && (a.date === date || a.date === null));
      const people = Array.from({ length: role.slots }, (_, slot) => {
        const found = mine.find(a => a.slot === slot);
        return found && found.person && names[found.person] ? names[found.person] : null;
      });
      const empty = people.filter(name => name === null).length;
      unfilled += empty;
      unfilledByDate[date] = (unfilledByDate[date] || 0) + empty;
      return { label: role.label, names: people };
    });
    groups.push({ heading: `${index === 0 ? 'Those Serving Today' : 'Those to Serve Next Sunday'}`, date, rows });
  }
  return { groups, unfilled, unfilledByDate };
}

// ---- Events ----------------------------------------------------------------

const STATUS_LABEL = { cancelled: 'CANCELLED', changed: 'CHANGED' };

// The events the bulletin window picks (calendar-logic), each marked with
// whether it is ticked. `choices = { [eventId]: { include?, membersOk? } }`.
// A public event is ticked unless the office or the event itself unticks it.
// A members-only event is ticked only when the office ticks "members-only OK"
// (Gary, 2026-11-16). Cancelled or changed events stay in the list.
export function fillEvents({ events = [], printDate, choices = {} }) {
  // The event's own `inBulletin` is the default tick, not a filter, so the
  // office can still see and re-tick it.
  const original = new Map(events.map(e => [ e.id, e ]));
  const candidates = bulletinEvents(events.map(e => ({ ...e, inBulletin: undefined })), printDate)
    .map(({ id }) => original.get(id))
    .map(e => {
      const choice = choices[e.id] || {};
      const memberOnly = e.visibility === 'members';
      const include = memberOnly
        ? choice.membersOk === true && choice.include !== false
        : (typeof choice.include === 'boolean' ? choice.include : e.inBulletin !== false);
      return {
        id: e.id,
        title: e.title,
        when: e.allDay ? daysText(e.startDate, e.endDate) : whenText(e.startsAt),
        location: e.location || '',
        status: e.status,
        statusLabel: STATUS_LABEL[e.status] || '',
        memberOnly,
        include
      };
    });
  return { candidates, included: candidates.filter(c => c.include) };
}

// ---- Birthdays and anniversaries -------------------------------------------

function ageOn(dateOfBirth, today) {
  const b = DATE_RE.exec(dateOfBirth || '');
  if (!b) {
    return null;
  }
  const t = parts(today);
  const passed = t.m > Number(b[2]) || (t.m === Number(b[2]) && t.d >= Number(b[3]));
  return t.y - Number(b[1]) - (passed ? 0 : 1);
}

// Adults only. With no date of birth we can't say, and for a printed list
// that means leaving the person out (the opposite of the directory's rule,
// which treats the unknown as a minor for the same reason: the safe side).
// `minors` (the announcements slide's church setting, LGC-136) lets an active
// minor's birthday through; a couple is never listed with a minor in it.
function listable(person, today, { minors = false } = {}) {
  const age = ageOn(person.dateOfBirth, today);
  return age !== null && (age >= 18 || minors) && !person.inactiveReason;
}

function monthDay(date) {
  return date.slice(5);
}

// The `count` days from `from` (7 for the bulletin's week).
function weekDays(from, count) {
  return Array.from({ length: count }, (_, i) => addDaysIso(from, i));
}

function matchesDay(stored, day) {
  if (!DATE_RE.test(stored || '')) {
    return false;
  }
  if (monthDay(stored) === monthDay(day)) {
    return true;
  }
  const { y } = parts(day);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return monthDay(stored) === '02-29' && monthDay(day) === '02-28' && !leap;
}

// People: [{ id, name, dateOfBirth, inactiveReason, hiddenFields }].
// Spouse links: [{ personA, personB, anniversary, deceased }] (ids). Only
// adults who are active, with the date not hidden, and no one who has died or
// whose spouse has. Never an age, a year or a baptism date. A 29 Feb date
// also matches 28 Feb in a common year. `days` is how many days from `from`;
// `includeMinors` lets active minors' birthdays in (never into a couple).
// An anniversary item carries `couple`, the short "M/M T. Long" form, when
// the first-listed spouse's first and last names are known.
export function fillBirthdays({ people = [], relationships = [], from, days: count = 7, includeMinors = false }) {
  const byId = new Map(people.map(person => [ person.id, person ]));
  const items = [];
  const days = weekDays(from, count);
  for (const day of days) {
    for (const person of people) {
      if (listable(person, day, { minors: includeMinors }) && !(person.hiddenFields || []).includes('birthday') &&
        matchesDay(person.dateOfBirth, day)) {
        items.push({ kind: 'birthday', date: day, text: person.name });
      }
    }
    for (const link of relationships) {
      const a = byId.get(link.personA);
      const b = byId.get(link.personB);
      if (!a || !b || link.deceased || !listable(a, day) || !listable(b, day)) {
        continue;
      }
      if ((a.hiddenFields || []).includes('anniversary') || (b.hiddenFields || []).includes('anniversary')) {
        continue;
      }
      if (matchesDay(link.anniversary, day)) {
        const item = { kind: 'anniversary', date: day, text: `${a.name} & ${b.name}` };
        if (a.firstName && a.lastName) {
          item.couple = `M/M ${a.firstName.trim().charAt(0).toUpperCase()}. ${a.lastName.trim()}`;
        }
        items.push(item);
      }
    }
  }
  return items;
}

const MONTHS = [ 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec' ];

// "Dec. 7th", as on the church's announcement slide. "May" has no stop.
export function pillDate(date) {
  const { m, d } = parts(date);
  const tens = d % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[d % 10] || 'th');
  const month = MONTHS[m - 1];
  return `${month}${month.length === 3 && month !== 'May' ? '.' : ''} ${d}${suffix}`;
}

// The announcements slide's rows (LGC-136): the Monday to Saturday after
// `sunday`, one row per day that has anyone, birthdays then anniversaries,
// a couple in its short form. Days with nobody are left off.
export function celebrationRows({ people = [], relationships = [], sunday, includeMinors = false }) {
  const items = fillBirthdays({
    people,
    relationships,
    from: addDaysIso(sunday, 1),
    days: 6,
    includeMinors
  });
  const rows = [];
  for (const item of items) {
    let row = rows.find(r => r.date === item.date);
    if (!row) {
      row = { date: item.date, label: pillDate(item.date), birthdays: [], anniversaries: [] };
      rows.push(row);
    }
    if (item.kind === 'birthday') {
      row.birthdays.push(item.text);
    } else {
      row.anniversaries.push(item.couple || item.text);
    }
  }
  return rows.map(({ date, label, birthdays, anniversaries }) => ({
    date,
    label,
    names: [ ...birthdays, ...anniversaries ]
  }));
}
