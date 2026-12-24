// Carrying last week's announcements into this week's box (LGC-160). Pure: it
// reads the typed text and decides, item by item, what still applies.
//
// An item is a blank-line separated paragraph, or one "- " line of a list.
// An item that names a date (Dec 19, December 19th, 12/19, Dec 19-21) is kept
// while its last date is on or after the Sunday of the new bulletin, and
// dropped once that date has passed. An item with no date is kept: the
// editor sees it listed as carried over and drops it by deleting the line.
// Nothing is rewritten: a kept item is copied exactly as typed.
import { addDaysIso } from './fill.js';

const MONTH_WORDS = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'
];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NAMED = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?(?:\\s*(?:-|–|—|to)\\s*(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?\\b)?(?:,?\\s+(\\d{4}))?`, 'gi');
const NUMERIC = /(?<![\w/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?![\d/])/g;

// "may" and "march" are also ordinary words, and 1/2 or 5/6 are also
// fractions and grades. A date in those forms only counts when what follows it
// reads like the end of a date: nothing, punctuation, a number, a capital
// letter, or a small linking word. "May 3 people" and "5/6 grade" don't count.
// When unsure the item is kept, so a person decides (LGC-160).
const LINKING = new Set([
  'at', 'from', 'through', 'thru', 'until', 'till', 'to', 'and', 'for', 'is', 'will', 'begins', 'starts', 'ends', 'deadline'
]);

function endsLikeADate(text, end) {
  const token = (text.slice(end).match(/^\s*(\S+)/) || [])[1];
  if (!token || /^[^A-Za-z0-9]/.test(token) || /^[0-9A-Z]/.test(token)) {
    return true;
  }
  return LINKING.has(token.toLowerCase().replace(/[^a-z]/g, ''));
}

// "may" and "march" count only when written with a capital.
function ordinaryWord(word) {
  return /^(may|march)$/i.test(word) && word !== word[0].toUpperCase() + word.slice(1).toLowerCase() && word !== word.toUpperCase();
}

// More days written after a date in the same month: "Jan 4, 11, 18 and 25",
// "12/19 & 26", "12/19-21". Each has to be later than the one before, and a
// clock time ("Dec 5, 6 pm", "Dec 5, 6:30") isn't a day. An item with several
// days is kept until the last one, not dropped after the first (LGC-160).
const MORE_DAYS = /^\s*(?:,\s*(?:and|or)\b|,|&|and\b|or\b|-|–|—|to\b|through\b|thru\b)\s*(\d{1,2})(?:st|nd|rd|th)?(?![\w:/])(?!\s*(?:[ap]\.?m\b|o'clock))/i;

function laterDays(text, end, day) {
  const days = [];
  let rest = text.slice(end);
  let last = day;
  for (let match = rest.match(MORE_DAYS); match && Number(match[1]) > last; match = rest.match(MORE_DAYS)) {
    last = Number(match[1]);
    days.push(last);
    rest = rest.slice(match[0].length);
  }
  return days;
}

function monthNumber(word) {
  const lower = word.toLowerCase();
  return MONTH_WORDS.findIndex(name => name.startsWith(lower.slice(0, 3))) + 1;
}

function iso(y, m, d) {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

// The year a year-less date means: the one that puts it nearest after
// `written`, the Sunday the text was typed for. A date more than ~90 days
// before that Sunday is read as next year's ("Jan 3" typed in December).
function inferYear(m, d, written) {
  const y = Number(written.slice(0, 4));
  const same = iso(y, m, d);
  if (!same) {
    return null;
  }
  return same < addDaysIso(written, -90) ? iso(y + 1, m, d) : same;
}

// Every date an item names, as YYYY-MM-DD, oldest first. `written` is the
// Sunday of the bulletin the text came from.
export function datesIn(text, written) {
  const found = [];
  const add = (year, m, d) => {
    const date = year ? iso(year, m, d) : inferYear(m, d, written);
    if (date) {
      found.push(date);
    }
  };
  const all = String(text);
  for (const match of all.matchAll(NAMED)) {
    const ambiguous = /^(may|march)$/i.test(match[1]);
    if (ordinaryWord(match[1]) || (ambiguous && !endsLikeADate(all, match.index + match[0].length))) {
      continue;
    }
    const m = monthNumber(match[1]);
    const year = match[4] ? Number(match[4]) : null;
    add(year, m, Number(match[2]));
    let last = Number(match[2]);
    if (match[3] && Number(match[3]) > last) {
      last = Number(match[3]);
      add(year, m, last);
    }
    laterDays(all, match.index + match[0].length, last).forEach(day => add(year, m, day));
  }
  for (const match of all.matchAll(NUMERIC)) {
    if (!endsLikeADate(all, match.index + match[0].length)) {
      continue;
    }
    let year = null;
    if (match[3]) {
      year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
    }
    add(year, Number(match[1]), Number(match[2]));
    laterDays(all, match.index + match[0].length, Number(match[2])).forEach(day => add(year, Number(match[1]), day));
  }
  return found.sort();
}

// The text as items: [{ text, block }] where `block` groups the lines that
// were in one paragraph or list, so a carried list stays a list.
export function announcementItems(text) {
  const items = [];
  String(text || '').replace(/\r\n?/g, '\n').split(/\n\s*\n/).forEach((chunk, block) => {
    const lines = chunk.split('\n').map(line => line.replace(/\s+$/, '')).filter(line => line.trim() !== '');
    if (!lines.length) {
      return;
    }
    if (lines.every(line => /^\s*[-*] /.test(line))) {
      lines.forEach(line => items.push({ text: line, block }));
    } else {
      items.push({ text: lines.join('\n'), block });
    }
  });
  return items;
}

// What carries from `previousText` (typed for the Sunday `previousWeek`) into
// the bulletin for the Sunday `weekOf`.
// Returns { text, carried, dropped }: `carried` and `dropped` are item texts.
export function carryOver({ previousText, previousWeek, weekOf }) {
  const carried = [];
  const dropped = [];
  const blocks = [];
  for (const item of announcementItems(previousText)) {
    const dates = datesIn(item.text, previousWeek);
    if (dates.length && dates[dates.length - 1] < weekOf) {
      dropped.push(item.text);
      continue;
    }
    carried.push(item.text);
    const last = blocks[blocks.length - 1];
    if (last && last.block === item.block) {
      last.lines.push(item.text);
    } else {
      blocks.push({ block: item.block, lines: [ item.text ] });
    }
  }
  return { text: blocks.map(block => block.lines.join('\n')).join('\n\n'), carried, dropped };
}
