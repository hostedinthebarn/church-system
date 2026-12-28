const test = require('node:test');
const assert = require('node:assert/strict');
const {
  argsHash, clip, eventSummary, seriesRefusal, validDate, nextMonth, MONTH, EVENT_FIELDS,
  directoryRows, searchRows, fold
} = require('../lib/mcp-tools.js');

test('validDate wants a real calendar day written YYYY-MM-DD', () => {
  for (const good of [ '2031-05-04', '2028-02-29', '2026-12-31' ]) {
    assert.equal(validDate(good), true, good);
  }
  for (const bad of [ '2031-02-31', '2027-02-29', '2031-5-4', '05/04/2031', '2031-05-04T10:00', '', null, undefined, 20310504 ]) {
    assert.equal(validDate(bad), false, String(bad));
  }
});

test('clip shortens long text with an ellipsis and leaves the rest alone', () => {
  assert.equal(clip('short', 10), 'short');
  assert.equal(clip('x'.repeat(300), 200).length, 200);
  assert.equal(clip('x'.repeat(300), 200).endsWith('…'), true);
  assert.equal(clip(undefined, 200), undefined);
  assert.equal(clip(5, 200), 5);
});

test('argsHash is the same for the same arguments however they are ordered, and not for others', () => {
  const a = argsHash({
    from: '2031-05-04',
    limit: 3,
    nested: {
      b: 1,
      a: [ {
        y: 1,
        x: 2
      } ]
    }
  });
  const b = argsHash({
    nested: {
      a: [ {
        x: 2,
        y: 1
      } ],
      b: 1
    },
    limit: 3,
    from: '2031-05-04'
  });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, argsHash({
    from: '2031-05-04',
    limit: 4
  }));
  assert.equal(argsHash(), argsHash({}));
  assert.equal(argsHash(null), argsHash({}));
  // The hash does not carry what was asked
  assert.equal(argsHash({ query: 'Mary Smith' }).includes('Smith'), false);
});

test('eventSummary gives the fields Claude reads, clips a long description, and notes a series', () => {
  const doc = {
    aposDocId: 'e1',
    aposMode: 'draft',
    title: 'Supper',
    description: 'd'.repeat(500),
    startDate: '2031-05-04',
    eventGroupId: 'g1',
    secret: 'never',
    _id: 'internal'
  };
  const short = eventSummary(doc);
  assert.equal(short.aposDocId, 'e1');
  assert.equal(short.description.length, 200);
  assert.equal(short.partOfSeries, true);
  assert.equal(short.aposMode, 'draft');
  assert.equal('secret' in short, false);
  assert.equal('_id' in short, false);
  assert.deepEqual(Object.keys(short).slice(1, 1 + EVENT_FIELDS.length), EVENT_FIELDS);
  assert.equal(eventSummary(doc, { long: true }).description.length, 500);
  assert.equal(eventSummary({ aposDocId: 'e2' }).partOfSeries, false);
});

test('a new event from Claude is one day; a series or a run of days is refused', () => {
  const go = doc => seriesRefusal({
    stored: null,
    doc,
    seriesScope: null
  });
  assert.equal(go({ dateType: 'single' }), null);
  assert.equal(go({}), null);
  assert.match(go({ dateType: 'repeat' }), /single-day event/);
  assert.match(go({ dateType: 'consecutive' }), /single-day event/);
});

test('changing one occurrence is allowed; changing what makes a series is not', () => {
  const stored = {
    dateType: 'single',
    repeatPattern: 'weekly',
    repeatEnds: 'never',
    place: 'Room 4'
  };
  const go = (changes, seriesScope = null) => seriesRefusal({
    stored,
    doc: {
      ...stored,
      ...changes
    },
    seriesScope
  });
  assert.equal(go({ place: 'Chapel' }), null);
  assert.equal(go({ startTime: '19:30' }), null);
  for (const changes of [
    { dateType: 'repeat' },
    { dateType: 'consecutive' },
    { repeatPattern: 'monthly' },
    { repeatEnds: 'until' },
    { repeatCount: 5 },
    { repeatUntil: '2032-01-01' },
    { endDate: '2031-05-06' }
  ]) {
    assert.match(go(changes), /series or a several-day event/, JSON.stringify(changes));
  }
});

test('"this and all after" is refused whatever else the save says', () => {
  for (const stored of [ null, { dateType: 'single' } ]) {
    assert.match(seriesRefusal({
      stored,
      doc: { dateType: 'single' },
      seriesScope: 'following'
    }), /all the dates after one/);
  }
  assert.equal(seriesRefusal({
    stored: { dateType: 'single' },
    doc: { dateType: 'single' },
    seriesScope: 'this'
  }), null);
});

test('nextMonth is the month after now on the church\'s calendar, and rolls over the year', () => {
  assert.equal(nextMonth(new Date('2026-12-28T12:00:00Z'), 'America/Chicago'), '2027-01');
  assert.equal(nextMonth(new Date('2026-06-15T12:00:00Z'), 'America/Chicago'), '2026-07');
  // 03:00 UTC on 1 December is still 30 November in Chicago
  assert.equal(nextMonth(new Date('2026-12-01T03:00:00Z'), 'America/Chicago'), '2026-12');
  // 23:30 on 30 June in Chicago is already 1 July in UTC
  assert.equal(nextMonth(new Date('2026-07-01T04:30:00Z'), 'America/Chicago'), '2026-07');
  assert.equal(nextMonth(new Date('2026-07-01T04:30:00Z'), 'UTC'), '2026-08');
  // The church's own zone when none is given
  assert.match(nextMonth(), MONTH);
});

test('MONTH wants a real month written YYYY-MM', () => {
  for (const good of [ '2031-01', '2031-12', '1999-09' ]) {
    assert.equal(MONTH.test(good), true, good);
  }
  for (const bad of [ '2031-00', '2031-13', '2031-1', '31-01', '2031-01-01', 'April', '' ]) {
    assert.equal(MONTH.test(bad), false, bad);
  }
});

// ---------- the directory ----------

const FIXTURE = {
  households: [
    {
      _id: 'h2',
      title: 'Brooks household',
      address: '1 Secret Lane'
    },
    {
      _id: 'h1',
      title: 'Anders household',
      address: '2 Secret Lane'
    },
    {
      _id: 'h3',
      title: 'Empty household'
    }
  ],
  people: [
    {
      _id: 'p1',
      firstName: 'José',
      lastName: 'Anders',
      householdIds: [ 'h1' ],
      email: 'jose@example.com',
      dateOfBirth: '1971-07-07'
    },
    {
      _id: 'p2',
      firstName: 'Mary',
      preferredName: 'Molly',
      lastName: 'Anders',
      householdIds: [ 'h1' ],
      cellphone: '555-0100'
    },
    {
      _id: 'p3',
      firstName: 'Pat',
      lastName: 'Brooks',
      householdIds: [ 'h2' ]
    },
    {
      _id: 'p4',
      firstName: 'Lost',
      lastName: 'Soul',
      householdIds: []
    }
  ],
  roles: [
    {
      title: 'Greeter',
      order: 2,
      groupIds: [ 'g1' ]
    },
    {
      title: 'Communion',
      order: 1,
      groupIds: [ 'g1' ]
    },
    {
      title: 'Singing',
      order: 3,
      groupIds: [ 'g2' ]
    }
  ],
  groups: [
    {
      _id: 'g1',
      membersIds: [ 'p2' ]
    },
    {
      _id: 'g2',
      membersIds: [ 'p3' ]
    }
  ]
};

test('fold takes off accents and capitals', () => {
  assert.equal(fold('José ÁNDERS ñandú'), 'jose anders nandu');
  assert.equal(fold(null), '');
  assert.equal(fold(undefined), '');
});

test('directoryRows is households with people, in order, with only names and serving roles', () => {
  const rows = directoryRows(FIXTURE);
  assert.deepEqual(rows, [
    {
      household: 'Anders household',
      people: [
        {
          name: 'José Anders',
          servingRoles: []
        },
        {
          name: 'Molly Anders',
          servingRoles: [ 'Communion', 'Greeter' ]
        }
      ]
    },
    {
      household: 'Brooks household',
      people: [
        {
          name: 'Pat Brooks',
          servingRoles: [ 'Singing' ]
        }
      ]
    }
  ]);
  const text = JSON.stringify(rows);
  for (const never of [ 'Secret Lane', 'example.com', '1971', '555-0100', 'Soul', 'Empty' ]) {
    assert.equal(text.includes(never), false, never);
  }
});

test('searchRows wants every word, ignores accents and capitals, and searches names, households and roles', () => {
  const rows = directoryRows(FIXTURE);
  const found = query => searchRows(rows, query).map(row => row.household);
  assert.deepEqual(found(''), [ 'Anders household', 'Brooks household' ]);
  assert.deepEqual(found(undefined), [ 'Anders household', 'Brooks household' ]);
  assert.deepEqual(found('JOSE'), [ 'Anders household' ]);
  assert.deepEqual(found('molly anders'), [ 'Anders household' ]);
  assert.deepEqual(found('anders brooks'), []);
  assert.deepEqual(found('greeter'), [ 'Anders household' ]);
  assert.deepEqual(found('singing pat'), [ 'Brooks household' ]);
  assert.deepEqual(found('  anders   '), [ 'Anders household' ]);
  // What was never shown cannot be found
  assert.deepEqual(found('secret'), []);
  assert.deepEqual(found('mary'), []);
});

test('todayIn is the church\'s date, which is not UTC\'s in the evening', () => {
  const { todayIn } = require('../lib/events-block.js');
  // 6pm Central is midnight UTC
  assert.equal(todayIn('America/Chicago', new Date('2026-12-28T05:59:00Z')), '2026-12-27');
  assert.equal(todayIn('America/Chicago', new Date('2026-12-28T06:01:00Z')), '2026-12-28');
  assert.equal(todayIn('UTC', new Date('2026-12-28T05:59:00Z')), '2026-12-28');
  // Summer: 7pm Central is midnight UTC
  assert.equal(todayIn('America/Chicago', new Date('2026-06-28T04:59:00Z')), '2026-06-27');
});
