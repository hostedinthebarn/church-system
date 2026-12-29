// LGC-101: the JSON-LD builders. The pages are tested in e2e/jsonld.spec.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  postalAddress, localIso, openingHours, churchNode, eventNode, serialize, scriptTag
} = require('../lib/jsonld.js');

const info = {
  address: '1 Main St, Springfield, TX 78000',
  phone: '(555) 010-0000',
  serviceTimes: [
    {
      label: 'Sunday Bible class',
      time: '9:00 am'
    },
    {
      label: 'Sunday worship',
      time: '10:00 am'
    },
    {
      label: 'Wednesday Bible class',
      time: '6:30 pm'
    }
  ]
};
const piece = (extra = {}) => ({
  title: 'Fellowship meal',
  start: new Date('2026-12-06T17:00:00Z'),
  end: new Date('2026-12-06T18:00:00Z'),
  place: 'Fellowship hall',
  ...extra
});
const ctx = {
  info,
  url: 'https://example.org/events/meal',
  locale: 'en'
};

test('the address is split into its parts, and kept whole when it has another shape', () => {
  assert.deepEqual(postalAddress(info.address), {
    '@type': 'PostalAddress',
    streetAddress: '1 Main St',
    addressLocality: 'Springfield',
    addressRegion: 'TX',
    postalCode: '78000'
  });
  assert.deepEqual(postalAddress('Behind the old mill'), {
    '@type': 'PostalAddress',
    streetAddress: 'Behind the old mill'
  });
  assert.equal(postalAddress(''), null);
});

test('opening hours come from the service times, with no closing time invented', () => {
  const hours = openingHours(info.serviceTimes);
  assert.deepEqual(hours.map(h => [ h.dayOfWeek, h.opens ]), [
    [ 'https://schema.org/Sunday', '09:00' ],
    [ 'https://schema.org/Sunday', '10:00' ],
    [ 'https://schema.org/Wednesday', '18:30' ]
  ]);
  assert.ok(hours.every(h => !('closes' in h)));
  // No weekday or no readable time: left out, not guessed.
  assert.deepEqual(openingHours([
    {
      label: 'Prayer meeting',
      time: '7:00 pm'
    },
    {
      label: 'Sunday class',
      time: 'to be confirmed'
    },
    {
      label: 'Domingo, clase',
      time: '9:00 am'
    }
  ]).map(h => h.opens), [ '09:00' ]);
});

test('the Church leaves out what the settings do not hold', () => {
  const bare = churchNode({
    site: { name: 'A Church' },
    info: {},
    url: 'https://example.org/'
  });
  assert.deepEqual(bare, {
    '@type': 'Church',
    name: 'A Church',
    url: 'https://example.org/'
  });
  const full = churchNode({
    site: { name: 'A Church' },
    info,
    url: 'https://example.org/',
    logoUrl: 'https://example.org/logo.png',
    latitude: 29.9,
    longitude: -96.8,
    locale: 'es'
  });
  assert.equal(full.telephone, info.phone);
  assert.equal(full.logo, 'https://example.org/logo.png');
  assert.deepEqual(full.geo, {
    '@type': 'GeoCoordinates',
    latitude: 29.9,
    longitude: -96.8
  });
  assert.equal(full.inLanguage, 'es');
  assert.equal(full.openingHoursSpecification.length, 3);
});

test('an empty latitude or longitude (null, empty, missing) gives no geo, never 0, 0', () => {
  for (const [ latitude, longitude ] of [ [ null, null ], [ '', '' ], [ undefined, undefined ], [ 29.9, null ], [ null, -96.8 ] ]) {
    const node = churchNode({
      site: { name: 'A Church' },
      info: { serviceTimes: [] },
      url: 'https://example.org/',
      latitude,
      longitude
    });
    assert.equal(node.geo, undefined, `${latitude},${longitude}`);
  }
});

test('the offset follows the daylight saving change', () => {
  // US clocks: forward 2026-03-08, back 2026-11-01.
  assert.equal(localIso('2026-03-07T18:00:00Z'), '2026-03-07T12:00:00-06:00');
  assert.equal(localIso('2026-03-08T17:00:00Z'), '2026-03-08T12:00:00-05:00');
  assert.equal(localIso('2026-10-31T17:00:00Z'), '2026-10-31T12:00:00-05:00');
  assert.equal(localIso('2026-11-01T18:00:00Z'), '2026-11-01T12:00:00-06:00');
  const march = eventNode(piece({
    start: new Date('2026-03-15T15:00:00Z'),
    end: new Date('2026-03-15T16:00:00Z')
  }), ctx);
  assert.equal(march.startDate, '2026-03-15T10:00:00-05:00');
  const november = eventNode(piece({
    start: new Date('2026-11-15T16:00:00Z'),
    end: new Date('2026-11-15T17:00:00Z')
  }), ctx);
  assert.equal(november.startDate, '2026-11-15T10:00:00-06:00');
  assert.equal(november.endDate, '2026-11-15T11:00:00-06:00');
});

test('a one-off event has the required fields', () => {
  const node = eventNode(piece({ description: 'Bring a dish' }), ctx);
  assert.equal(node['@type'], 'Event');
  assert.equal(node.name, 'Fellowship meal');
  assert.equal(node.startDate, '2026-12-06T11:00:00-06:00');
  assert.equal(node.description, 'Bring a dish');
  assert.equal(node.eventAttendanceMode, 'https://schema.org/OfflineEventAttendanceMode');
  assert.equal(node.location['@type'], 'Place');
  assert.equal(node.location.name, 'Fellowship hall');
  assert.equal(node.location.address.postalCode, '78000');
  assert.equal(node.eventStatus, undefined);
});

test('a whole-day event has dates and no offset', () => {
  const node = eventNode(piece({
    allDay: true,
    startDate: '2026-12-10',
    endDate: '2026-12-12'
  }), ctx);
  assert.equal(node.startDate, '2026-12-10');
  assert.equal(node.endDate, '2026-12-12');
});

test('a regular service is no Event unless it is cancelled', () => {
  assert.equal(eventNode(piece({ regularService: true }), ctx), null);
  assert.equal(eventNode(piece({
    regularService: true,
    status: 'scheduled'
  }), ctx), null);
  assert.equal(eventNode(piece({
    regularService: true,
    status: 'cancelled'
  }), ctx).eventStatus, 'https://schema.org/EventCancelled');
  // A changed regular service gives no Event at all.
  assert.equal(eventNode(piece({
    regularService: true,
    status: 'changed'
  }), ctx), null);
});

test('a changed one-off is an Event with no eventStatus', () => {
  const node = eventNode(piece({ status: 'changed' }), ctx);
  assert.equal(node.name, 'Fellowship meal');
  assert.equal(node.eventStatus, undefined);
});

test('a cancelled one-off carries EventCancelled; a members-only event is never marked up', () => {
  assert.equal(eventNode(piece({ status: 'cancelled' }), ctx).eventStatus, 'https://schema.org/EventCancelled');
  assert.equal(eventNode(piece({ publicEvent: false }), ctx), null);
  assert.equal(eventNode(piece({
    publicEvent: false,
    status: 'cancelled'
  }), ctx), null);
});

test('a </script> in a title cannot end the tag, and the value survives', () => {
  const title = '</script><img src=x onerror=alert(1)> & more';
  const tag = scriptTag([ eventNode(piece({
    title,
    description: '<!-- x'
  }), ctx) ]);
  assert.equal(tag.match(/<\/script>/g).length, 1);
  assert.ok(tag.endsWith('</script>'));
  const body = tag.replace(/^<script type="application\/ld\+json">/, '').replace(/<\/script>$/, '');
  assert.doesNotMatch(body, /[<>&]/);
  const parsed = JSON.parse(body);
  assert.equal(parsed['@graph'][0].name, title);
  assert.equal(JSON.parse(serialize({ a: 'x\u2028y\u2029z' })).a, 'x\u2028y\u2029z');
  assert.doesNotMatch(serialize({ a: 'x\u2028y\u2029z' }), /[\u2028\u2029]/);
});

test('no nodes, no script tag', () => {
  assert.equal(scriptTag([]), '');
});

test('an Event carries inLanguage when the page has a locale', () => {
  assert.equal(eventNode(piece(), {
    ...ctx,
    locale: 'es'
  }).inLanguage, 'es');
});

test('an event with no place of its own is at the church', () => {
  const node = eventNode(piece({ place: '' }), {
    ...ctx,
    churchName: 'A Church'
  });
  assert.equal(node.location.name, 'A Church');
  assert.equal(node.location.address.postalCode, '78000');
});

// Gary, 2026-12-07: a repeating event is one Event, on its next occurrence.
test('a repeating event is marked up once: its next occurrence, plus any cancelled one', () => {
  const rule = JSON.stringify({
    freq: 'weekly',
    start: '2026-11-04',
    time: '18:00',
    durationMinutes: 60
  });
  const occurrence = (date, extra = {}) => piece({
    title: 'Choir practice',
    eventGroupId: 'g1',
    seriesRule: rule,
    ruleDate: date,
    startDate: date,
    isClone: date !== '2026-11-04',
    ...extra
  });
  const on = {
    ...ctx,
    today: '2026-12-07'
  };
  // Monday 7 Dec: the next Wednesday is the 9th.
  assert.equal(eventNode(occurrence('2026-12-02'), on), null);
  assert.ok(eventNode(occurrence('2026-12-09'), on));
  assert.equal(eventNode(occurrence('2026-12-16'), on), null);
  assert.equal(eventNode(occurrence('2026-11-04'), on), null);
  // A cancelled one is still news.
  assert.equal(eventNode(occurrence('2026-12-16', { status: 'cancelled' }), on).eventStatus, 'https://schema.org/EventCancelled');
  // Moved to the Thursday: it keeps its rule date, so it is still the lead.
  assert.ok(eventNode(occurrence('2026-12-09', { startDate: '2026-12-10' }), on));
  // On the day itself it is still the next one.
  assert.ok(eventNode(occurrence('2026-12-09'), {
    ...ctx,
    today: '2026-12-09'
  }));
  // An ended series marks nothing up.
  const ended = JSON.stringify({
    freq: 'weekly',
    start: '2026-01-07',
    time: '18:00',
    until: '2026-03-25'
  });
  assert.equal(eventNode(occurrence('2026-03-25', { seriesRule: ended }), on), null);
  // No readable rule: only the series' first record.
  assert.ok(eventNode(occurrence('2026-11-04', { seriesRule: 'not json' }), on));
  assert.equal(eventNode(occurrence('2026-12-09', { seriesRule: undefined }), on), null);
  // A series that starts months from now is marked on its first occurrence.
  const later = JSON.stringify({
    freq: 'weekly',
    start: '2027-06-02',
    time: '18:00'
  });
  assert.ok(eventNode(occurrence('2027-06-02', { seriesRule: later }), on));
  assert.equal(eventNode(occurrence('2027-06-09', { seriesRule: later }), on), null);
  // A one-off is unaffected.
  assert.ok(eventNode(piece(), on));
});

// LGC-102: a recorded move.
const earlier = (at, allDay = false) => ({
  at,
  allDay
});

test('a moved one-off is EventRescheduled with its old start, in the offset of that day', () => {
  // Moved from Tue 15 Dec (CST) to a summer date (CDT): each offset is its own.
  const node = eventNode(piece({
    start: new Date('2026-06-02T17:00:00Z'),
    end: new Date('2026-06-02T18:00:00Z'),
    previousStartDates: [ earlier('2026-12-15T18:00:00.000Z') ]
  }), ctx);
  assert.equal(node.eventStatus, 'https://schema.org/EventRescheduled');
  assert.equal(node.previousStartDate, '2026-12-15T12:00:00-06:00');
  assert.equal(node.startDate, '2026-06-02T12:00:00-05:00');
  assert.equal(eventNode(piece({
    previousStartDates: [ earlier('2026-06-02T17:00:00.000Z') ]
  }), ctx).previousStartDate, '2026-06-02T12:00:00-05:00');
});

test('a second move gives two previousStartDate values, oldest first', () => {
  const node = eventNode(piece({
    previousStartDates: [ earlier('2026-12-01T18:00:00.000Z'), earlier('2026-12-03T18:00:00.000Z') ]
  }), ctx);
  assert.deepEqual(node.previousStartDate, [ '2026-12-01T12:00:00-06:00', '2026-12-03T12:00:00-06:00' ]);
});

test('a moved whole-day event gives dates only', () => {
  const node = eventNode(piece({
    allDay: true,
    startDate: '2026-12-20',
    previousStartDates: [ earlier('2026-12-15T06:00:00.000Z', true) ]
  }), ctx);
  assert.equal(node.previousStartDate, '2026-12-15');
});

test('a moved and then cancelled event is EventCancelled with no previousStartDate', () => {
  const node = eventNode(piece({
    status: 'cancelled',
    previousStartDates: [ earlier('2026-12-01T18:00:00.000Z') ]
  }), ctx);
  assert.equal(node.eventStatus, 'https://schema.org/EventCancelled');
  assert.equal('previousStartDate' in node, false);
});

test('a changed event with no recorded move, or an empty list, still has no eventStatus', () => {
  assert.equal('eventStatus' in eventNode(piece({
    status: 'changed',
    previousStartDates: []
  }), ctx), false);
  assert.equal('previousStartDate' in eventNode(piece({ status: 'changed' }), ctx), false);
});

// LGC-157: postponed, new date not set.
test('a postponed one-off is EventPostponed and keeps its original startDate', () => {
  const node = eventNode(piece({ status: 'postponed' }), ctx);
  assert.equal(node.eventStatus, 'https://schema.org/EventPostponed');
  assert.equal(node.startDate, '2026-12-06T11:00:00-06:00');
  assert.equal('previousStartDate' in node, false);
});

test('postponed wins over an earlier recorded move; a new date and status back gives EventRescheduled', () => {
  const moved = [ { at: '2026-12-01T18:00:00.000Z', allDay: false } ];
  assert.equal(eventNode(piece({ status: 'postponed', previousStartDates: moved }), ctx).eventStatus, 'https://schema.org/EventPostponed');
  assert.equal(eventNode(piece({ status: 'scheduled', previousStartDates: moved }), ctx).eventStatus, 'https://schema.org/EventRescheduled');
});

test('a postponed regular service is an Event; a members-only postponed event is not', () => {
  assert.equal(eventNode(piece({ regularService: true, status: 'postponed' }), ctx).eventStatus, 'https://schema.org/EventPostponed');
  assert.equal(eventNode(piece({ publicEvent: false, status: 'postponed' }), ctx), null);
});
