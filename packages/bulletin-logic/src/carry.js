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
const NAMED = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*(?:-|–|—|to)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b)?(?:,?\\s+(\\d{4}))?`, 'gi');
const NUMERIC = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?![\d/])/g;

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
  for (const match of String(text).matchAll(NAMED)) {
    const m = monthNumber(match[1]);
    const year = match[4] ? Number(match[4]) : null;
    add(year, m, Number(match[2]));
    if (match[3] && Number(match[3]) > Number(match[2])) {
      add(year, m, Number(match[3]));
    }
  }
  for (const match of String(text).matchAll(NUMERIC)) {
    let year = null;
    if (match[3]) {
      year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
    }
    add(year, Number(match[1]), Number(match[2]));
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
