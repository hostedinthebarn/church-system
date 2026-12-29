// JSON-LD structured data for the public pages (LGC-101): a `Church` on the
// home page and an `Event` for each one-off public event. Every value comes
// from the church's settings or the event itself: nothing is written here and
// nothing is guessed. A value that isn't there is left out.
//
// Regular services (the Sunday class and worship, the Wednesday class) are
// never Events: 52 a year reads as spam, and their times belong to the
// church's openingHoursSpecification. A regular service appears as an Event
// only when it is cancelled (EventCancelled) or postponed (EventPostponed,
// LGC-157). A changed one would only repeat
// the opening hours, so it gets none (Gary, 2026-11-27).
//
// Any other repeating event is one Event, not one per occurrence: only its
// next occurrence (the first on or after today) is marked up, wherever it
// appears. A cancelled occurrence is still marked, as EventCancelled (a
// postponed one as EventPostponed)
// (Gary, 2026-12-07).
const { instantToLocal, expandRule } = require('@church-system/calendar-logic');
const { offsetMinutes, toMs } = require('@church-system/calendar-logic');

const CONTEXT = 'https://schema.org';

// The rule date of a series' next occurrence on or after `today`; null when
// the series has ended, undefined when its rule can't be read.
// Weekly and nth-weekday rules repeat within five weeks; 62 days covers both.
function nextRuleDate(seriesRule, today) {
  let rule;
  try {
    rule = JSON.parse(seriesRule);
  } catch (error) {
    return undefined;
  }
  // From today, or from the start when the series hasn't begun.
  const from = rule.start && rule.start > today ? rule.start : today;
  const through = new Date(`${from}T12:00:00Z`);
  through.setUTCDate(through.getUTCDate() + 62);
  try {
    const next = expandRule(rule, through.toISOString().slice(0, 10)).find(o => o.date >= today);
    return next ? next.date : null;
  } catch (error) {
    return undefined;
  }
}

// True when a piece is the one occurrence of its series to mark up: not in a
// series, or its next occurrence. Without a readable rule, only the series'
// first record (not a copy) is marked.
function isSeriesLead(piece, today) {
  if (!piece.eventGroupId) {
    return true;
  }
  const next = piece.seriesRule ? nextRuleDate(piece.seriesRule, today) : undefined;
  if (next === undefined) {
    return !piece.isClone;
  }
  return (piece.ruleDate || piece.startDate) === next;
}

// The settings hold the address as one line: "646 E Hwy 71 Business, La
// Grange, TX 78945". Split it when it has that shape; otherwise keep the
// whole line as the street address rather than guess at its parts. The
// country isn't in the settings, so it is left out.
function postalAddress(address) {
  const text = String(address || '').trim();
  if (!text) {
    return null;
  }
  const m = /^(.+?),\s*([^,]+),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/.exec(text);
  if (!m) {
    return {
      '@type': 'PostalAddress',
      streetAddress: text
    };
  }
  return {
    '@type': 'PostalAddress',
    streetAddress: m[1].trim(),
    addressLocality: m[2].trim(),
    addressRegion: m[3].toUpperCase(),
    postalCode: m[4]
  };
}

// An instant as ISO 8601 in the church's time zone, with the offset in force on that
// day: 2026-03-08T12:00:00-05:00 but 2026-03-07T12:00:00-06:00.
function localIso(instant) {
  const ms = toMs(instant);
  const { date, time } = instantToLocal(new Date(ms));
  const minutes = offsetMinutes(ms);
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${date}T${time}:00${sign}${hh}:${mm}`;
}

const DAYS = [
  [ 'Sunday', /\b(sunday|domingo)s?\b/ ],
  [ 'Monday', /\b(monday|lunes)\b/ ],
  [ 'Tuesday', /\b(tuesday|martes)\b/ ],
  [ 'Wednesday', /\b(wednesday|miercoles)\b/ ],
  [ 'Thursday', /\b(thursday|jueves)\b/ ],
  [ 'Friday', /\b(friday|viernes)\b/ ],
  [ 'Saturday', /\b(saturday|sabado)\b/ ]
];

function dayOf(label) {
  const plain = String(label || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const found = DAYS.find(([ , pattern ]) => pattern.test(plain));
  return found ? found[0] : null;
}

// "9:00 am", "6:30 pm", "18:30" to "09:00". Anything else is null.
function timeOf(text) {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?\s*m\.?)?\s*$/i.exec(String(text || ''));
  if (!m) {
    return null;
  }
  let hours = Number(m[1]);
  const minutes = Number(m[2] || 0);
  if (m[3]) {
    if (hours < 1 || hours > 12) {
      return null;
    }
    hours = (hours % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
  }
  if (hours > 23 || minutes > 59) {
    return null;
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

// One entry per service time the office has set that names a weekday and a
// time. The settings hold a label and a time and no end time, so only `opens`
// is given: closing times aren't invented.
function openingHours(serviceTimes) {
  const out = [];
  for (const item of serviceTimes || []) {
    const day = dayOf(item && item.label);
    const opens = timeOf(item && item.time);
    if (day && opens) {
      out.push({
        '@type': 'OpeningHoursSpecification',
        name: item.label,
        dayOfWeek: `${CONTEXT}/${day}`,
        opens
      });
    }
  }
  return out;
}

// `ctx`: { site, info, url, logoUrl, locale, latitude, longitude }
function churchNode(ctx) {
  const {
    site, info = {}, url, logoUrl, locale
  } = ctx;
  const node = {
    '@type': 'Church',
    name: site.name,
    url
  };
  if (logoUrl) {
    node.logo = logoUrl;
  }
  const address = postalAddress(info.address);
  if (address) {
    node.address = address;
  }
  if (info.phone) {
    node.telephone = info.phone;
  }
  const lat = Number(ctx.latitude);
  const lon = Number(ctx.longitude);
  const unset = value => value === undefined || value === null || value === '';
  if (!unset(ctx.latitude) && !unset(ctx.longitude) &&
    Number.isFinite(lat) && Number.isFinite(lon)) {
    node.geo = {
      '@type': 'GeoCoordinates',
      latitude: lat,
      longitude: lon
    };
  }
  const hours = openingHours(info.serviceTimes);
  if (hours.length) {
    node.openingHoursSpecification = hours;
  }
  if (locale) {
    node.inLanguage = locale;
  }
  return node;
}

// The earlier starts of a moved event as ISO strings, oldest first: a date
// for a whole-day start, the church's time with its offset otherwise.
function previousStarts(piece) {
  const out = [];
  for (const item of piece.previousStartDates || []) {
    if (!item || !item.at) {
      continue;
    }
    out.push(item.allDay ? instantToLocal(new Date(toMs(item.at))).date : localIso(item.at));
  }
  return out;
}

// An Event for one piece, or null when it must not be marked up: a members-only
// event (private), a regular service that is not cancelled, or an occurrence
// of a repeating event other than its next one (unless cancelled or postponed).
// `ctx`: { info, churchName, url (the event's own address), locale, today }
function eventNode(piece, ctx) {
  if (!piece || piece.publicEvent === false) {
    return null;
  }
  const status = piece.status || 'scheduled';
  const news = status === 'cancelled' || status === 'postponed';
  if (piece.regularService && !news) {
    return null;
  }
  if (!news && !isSeriesLead(piece, ctx.today || instantToLocal(new Date()).date)) {
    return null;
  }
  if (!piece.start || !piece.title) {
    return null;
  }
  const node = {
    '@type': 'Event',
    name: piece.title
  };
  if (piece.allDay) {
    // A whole day has a date and no time or offset.
    node.startDate = piece.startDate || instantToLocal(new Date(toMs(piece.start))).date;
    const last = piece.endDate || node.startDate;
    if (last !== node.startDate) {
      node.endDate = last;
    }
  } else {
    node.startDate = localIso(piece.start);
    if (piece.end && toMs(piece.end) > toMs(piece.start)) {
      node.endDate = localIso(piece.end);
    }
  }
  if (piece.description) {
    node.description = piece.description;
  }
  // The newest state wins: a cancelled event is EventCancelled even if it
  // was moved first, and carries no previousStartDate (Google ties that to
  // EventRescheduled alone). A recorded move is EventRescheduled with the old
  // starts, oldest first (LGC-102). 'changed' (a guest speaker, a new room)
  // is not a reschedule, so with no recorded move it adds no eventStatus:
  // EventRescheduled would say the date moved (Gary, 2026-11-27).
  // Postponed (LGC-157): the new date isn't set, so startDate stays the
  // original and the status is EventPostponed. Once the office sets a new
  // date it also sets the status back, and the recorded move above takes over
  // as EventRescheduled. Like cancelled, it carries no previousStartDate.
  const earlier = previousStarts(piece);
  if (status === 'cancelled') {
    node.eventStatus = `${CONTEXT}/EventCancelled`;
  } else if (status === 'postponed') {
    node.eventStatus = `${CONTEXT}/EventPostponed`;
  } else if (earlier.length) {
    node.eventStatus = `${CONTEXT}/EventRescheduled`;
    node.previousStartDate = earlier.length === 1 ? earlier[0] : earlier;
  }
  node.eventAttendanceMode = `${CONTEXT}/OfflineEventAttendanceMode`;
  const address = postalAddress(ctx.info && ctx.info.address);
  if (piece.place || address) {
    const place = { '@type': 'Place' };
    // Google wants a name on the Place: the church's own, when no place is set.
    const name = piece.place || ctx.churchName;
    if (name) {
      place.name = name;
    }
    if (address) {
      place.address = address;
    }
    node.location = place;
  }
  if (ctx.url) {
    node.url = ctx.url;
  }
  if (ctx.locale) {
    node.inLanguage = ctx.locale;
  }
  return node;
}

// JSON for inside a <script> element. JSON.stringify leaves `<`, `>` and `&`
// alone, so a `</script>` in an event title would end the tag and let the rest
// run as HTML. They are written as \u escapes, which JSON parsers read back as
// the same characters. U+2028 and U+2029 are escaped too.
function serialize(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function scriptTag(nodes) {
  if (!nodes.length) {
    return '';
  }
  return `<script type="application/ld+json">${serialize({
    '@context': CONTEXT,
    '@graph': nodes
  })}</script>`;
}

module.exports = {
  postalAddress,
  localIso,
  openingHours,
  churchNode,
  eventNode,
  isSeriesLead,
  serialize,
  scriptTag
};
