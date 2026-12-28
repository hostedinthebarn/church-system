// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
//
// LGC-208, part 1: the church's own tools on Apostrophe's MCP server: whoami and
// events_list, the audit of every call, and the rule that Claude adds and moves
// single occurrences only. Real MCP client, real route, real cap.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, makeHousehold, makePerson
} = require('./helpers.js');
const {
  stubOauth, connect, call, closeAll
} = require('./mcp-client.js');
const { todayIn } = require('../lib/events-block.js');
const { timeZone } = require('../lib/time-zone.js');

const EVENT = '@apostrophecms/event';

let apos;
let system;
const users = {};
const clients = [];

const addDays = (iso, days) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
// The church's today, not UTC's: the two differ every evening
const today = todayIn(timeZone(), new Date());

async function addEvent(values) {
  const manager = apos.doc.getManager(EVENT);
  return manager.insert(system, {
    ...manager.newInstance(),
    startTime: '10:00',
    endTime: '11:00',
    place: 'Auditorium',
    publicEvent: true,
    dateType: 'single',
    ...values
  });
}

test.before(async () => {
  apos = await start({
    'church-roles': {},
    'event-office': {},
    'church-mcp': {},
    '@apostrophecms/mcp': { enabled: true },
    '@apostrophecms/harness': { options: { publishMcp: false } }
  }, { baseUrl: 'http://localhost:3000' });
  system = apos.task.getReq({ mode: 'draft' });
  const household = await makeHousehold(apos, system, { title: 'Tools household' });
  const person = async (firstName, extra = {}) => makePerson(apos, system, household, {
    firstName,
    lastName: 'Tools',
    email: `${firstName.toLowerCase()}@example.com`,
    ...extra
  });
  const office = await person('Officer', { officeAdmin: true });
  const editor = await person('Editor', { eventEditor: true });
  const user = (who, role) => ({
    _id: `user-${who._id}`,
    username: `person-${who._id}`,
    title: who.title,
    role,
    personId: who._id
  });
  users.office = user(office, 'admin');
  users.editor = user(editor, 'guest');
  stubOauth(apos, users);
});

test.after(async () => {
  await closeAll(clients);
  await destroy(apos);
});

const auditFor = tool => apos.churchAudit.collection
  .find({ recordTitle: `Claude: ${tool}` })
  .sort({ at: 1 })
  .toArray();

// ---------- the tools are Claude's, not the site assistant's ----------

test('the church\'s tools are offered to MCP and not to the site\'s own assistant', () => {
  const names = door => apos.aposHarness.getDoorTools(door).map(tool => tool.name);
  for (const name of [ 'whoami', 'events_list' ]) {
    assert.equal(names('mcp').includes(name), true, `${name} on mcp`);
    assert.equal(names('assistant').includes(name), false, `${name} on assistant`);
  }
});

// ---------- whoami ----------

test('whoami says who signed in, and that Claude works as a contributor', async () => {
  const mine = await call(await connect(apos, 'office', clients), 'whoami');
  assert.equal(mine.error, false, mine.text);
  assert.equal(mine.json.role, 'admin');
  assert.equal(mine.json.actingRole, 'contributor');
  assert.equal(mine.json.personId, users.office.personId);
  assert.equal(mine.json.draftsOnly, true);
  assert.equal(mine.json.title, users.office.title);

  const editor = await call(await connect(apos, 'editor', clients), 'whoami');
  assert.equal(editor.json.role, 'guest');
  assert.equal(editor.json.actingRole, 'contributor');
});

// ---------- events_list ----------

test('events_list lists from today, in date order, with each occurrence\'s details', async () => {
  const long = 'x'.repeat(500);
  await addEvent({
    title: 'Tools yesterday',
    startDate: addDays(today, -1)
  });
  await addEvent({
    title: 'Tools later',
    startDate: addDays(today, 9),
    startTime: '09:00'
  });
  await addEvent({
    title: 'Tools soon',
    startDate: addDays(today, 2),
    description: long
  });
  await addEvent({
    title: 'Tools soon early',
    startDate: addDays(today, 2),
    startTime: '08:00'
  });
  const client = await connect(apos, 'office', clients);
  const result = await call(client, 'events_list', { limit: 50 });
  assert.equal(result.error, false, result.text);
  assert.equal(result.json.from, today);
  const titles = result.json.events.map(event => event.title).filter(title => title.startsWith('Tools'));
  assert.deepEqual(titles, [ 'Tools soon early', 'Tools soon', 'Tools later' ]);
  const soon = result.json.events.find(event => event.title === 'Tools soon');
  assert.equal(soon.description.length <= 200, true);
  assert.equal(soon.startDate, addDays(today, 2));
  assert.equal(soon.partOfSeries, false);
  assert.equal(soon.aposMode, 'draft');
  assert.equal(typeof soon.aposDocId, 'string');
});

test('events_list\'s "today" is the church\'s, not UTC\'s: an evening event is still today', async () => {
  // 9pm on 14 January in Central time is already the 15th in UTC
  const evening = new Date('2031-01-15T03:00:00Z');
  assert.equal(todayIn(timeZone(), evening), '2031-01-14');
  await addEvent({
    title: 'Tools evening before',
    startDate: '2031-01-13'
  });
  await addEvent({
    title: 'Tools evening tonight',
    startDate: '2031-01-14',
    startTime: '19:00',
    endTime: '20:00'
  });
  await addEvent({
    title: 'Tools evening tomorrow',
    startDate: '2031-01-15'
  });
  const was = apos.churchMcp.now;
  apos.churchMcp.now = () => evening;
  try {
    const client = await connect(apos, 'office', clients);
    const result = await call(client, 'events_list', {
      to: '2031-01-31',
      limit: 50
    });
    assert.equal(result.error, false, result.text);
    assert.equal(result.json.from, '2031-01-14');
    assert.deepEqual(
      result.json.events.map(event => event.title).filter(title => title.startsWith('Tools evening')),
      [ 'Tools evening tonight', 'Tools evening tomorrow' ]
    );
  } finally {
    apos.churchMcp.now = was;
  }
});

test('events_list takes a date range and pages', async () => {
  const client = await connect(apos, 'office', clients);
  const ranged = await call(client, 'events_list', {
    from: addDays(today, 2),
    to: addDays(today, 2),
    limit: 50
  });
  assert.deepEqual(
    ranged.json.events.map(event => event.title).filter(title => title.startsWith('Tools')).sort(),
    [ 'Tools soon', 'Tools soon early' ]
  );
  const first = await call(client, 'events_list', {
    from: addDays(today, 2),
    to: addDays(today, 9),
    limit: 1
  });
  assert.equal(first.json.events.length, 1);
  assert.equal(first.json.more, true);
  assert.equal(first.json.total >= 3, true);
  const last = await call(client, 'events_list', {
    from: addDays(today, 2),
    to: addDays(today, 9),
    limit: 1,
    page: first.json.total
  });
  assert.equal(last.json.more, false);
  assert.equal(last.json.page, first.json.total);
});

test('events_list refuses what is not a date, or an argument it does not have', async () => {
  const client = await connect(apos, 'office', clients);
  for (const args of [
    { from: '2031-02-31' },
    { to: 'next week' },
    { from: '2031-5-4' },
    { limit: 0 },
    { limit: 51 },
    { page: 0 },
    { everything: true }
  ]) {
    const result = await call(client, 'events_list', args);
    assert.equal(result.error, true, JSON.stringify(args));
  }
});

test('a member-editor, who connects as a contributor, lists events too', async () => {
  const result = await call(await connect(apos, 'editor', clients), 'events_list', { limit: 5 });
  assert.equal(result.error, false, result.text);
  assert.equal(Array.isArray(result.json.events), true);
});

// ---------- the audit trail ----------

test('every call is written to the audit trail: who, which tool, a hash of what was asked, the outcome', async () => {
  const before = (await auditFor('events_list')).length;
  const client = await connect(apos, 'office', clients);
  await call(client, 'events_list', {
    from: addDays(today, 5),
    limit: 3
  });
  await call(client, 'events_list', { from: '2031-02-31' });
  const entries = (await auditFor('events_list')).slice(before);
  assert.equal(entries.length, 2);
  const [ ok, refused ] = entries;
  assert.equal(ok.action, 'mcp-tool');
  assert.equal(ok.by.title, users.office.title);
  assert.deepEqual(ok.personIds, [ users.office.personId ]);
  assert.equal(ok.changes[0].new, 'ok');
  assert.match(ok.changes[1].new, /^[0-9a-f]{64}$/);
  // What was asked is not kept
  assert.equal(JSON.stringify(ok).includes(addDays(today, 5)), false);
  assert.match(refused.changes[0].new, /^refused: from must be a real date/);
  assert.notEqual(refused.changes[1].new, ok.changes[1].new);
});

test('the same question hashes the same; a different one does not', async () => {
  const before = (await auditFor('events_list')).length;
  const client = await connect(apos, 'office', clients);
  await call(client, 'events_list', {
    limit: 2,
    from: addDays(today, 1)
  });
  await call(client, 'events_list', {
    from: addDays(today, 1),
    limit: 2
  });
  await call(client, 'events_list', {
    from: addDays(today, 1),
    limit: 3
  });
  const hashes = (await auditFor('events_list')).slice(before).map(entry => entry.changes[1].new);
  assert.equal(hashes[0], hashes[1]);
  assert.notEqual(hashes[0], hashes[2]);
});

test('with no audit trail a tool does nothing', async () => {
  const trail = apos.churchAudit;
  apos.churchAudit = undefined;
  try {
    const result = await call(await connect(apos, 'office', clients), 'events_list', {});
    assert.equal(result.error, true);
    assert.match(result.text, /audit trail is not available/);
  } finally {
    apos.churchAudit = trail;
  }
});

// ---------- one occurrence at a time ----------

const eventValues = {
  startDate: addDays(today, 30),
  startTime: '18:00',
  endTime: '19:30',
  place: 'Fellowship hall',
  publicEvent: false
};

function writes(result) {
  assert.equal(result.error, false, result.text);
  return result.json;
}

test('Claude can add a single-day event, and cannot add a repeating or several-day one', async () => {
  const client = await connect(apos, 'office', clients);
  const single = writes(await call(client, 'create_piece', {
    type: EVENT,
    title: 'Tools single supper',
    values: eventValues
  }));
  assert.equal(single.written.length, 1, JSON.stringify(single));
  for (const dateType of [ 'repeat', 'consecutive' ]) {
    const result = writes(await call(client, 'create_piece', {
      type: EVENT,
      title: `Tools ${dateType} supper`,
      values: {
        ...eventValues,
        dateType,
        repeatPattern: 'weekly',
        repeatEnds: 'never',
        endDate: addDays(today, 33)
      }
    }));
    assert.equal(result.written.length, 0, `${dateType} was written`);
    assert.equal(result.refused.length, 1, dateType);
    assert.match(result.refused[0].message, /single-day event/);
    assert.equal(await apos.doc.db.countDocuments({
      type: EVENT,
      title: `Tools ${dateType} supper`
    }), 0);
  }
});

test('Claude can change one occurrence of a series, but not the series itself', async () => {
  // A weekly series made as the office does, in the editor
  const manager = apos.doc.getManager(EVENT);
  const made = await manager.insert(system, {
    ...manager.newInstance(),
    title: 'Tools weekly class',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'never',
    startDate: addDays(today, 3),
    startTime: '19:00',
    endTime: '20:00',
    place: 'Room 4',
    publicEvent: true
  });
  const occurrences = await apos.doc.db.find({
    type: EVENT,
    eventGroupId: made.eventGroupId,
    aposMode: 'draft'
  }).sort({ startDate: 1 }).toArray();
  assert.equal(occurrences.length > 2, true);

  const client = await connect(apos, 'office', clients);
  const one = occurrences[1];
  // One occurrence: allowed, and it becomes its own
  const moved = writes(await call(client, 'update_document', {
    targets: [ {
      _id: one._id,
      values: { place: 'Chapel' }
    } ]
  }));
  assert.equal(moved.written.length, 1, JSON.stringify(moved));
  const stored = await apos.doc.db.findOne({ _id: one._id });
  assert.equal(stored.place, 'Chapel');
  assert.equal(stored.seriesException, true);
  assert.notEqual((await apos.doc.db.findOne({ _id: occurrences[2]._id })).place, 'Chapel');

  // The series itself: refused, whichever way it is asked
  // (An occurrence is stored as a single day, so "single" would change nothing.)
  for (const values of [
    { dateType: 'repeat' },
    { dateType: 'consecutive' },
    { repeatPattern: 'daily' },
    { repeatEnds: 'until' },
    { endDate: addDays(today, 40) }
  ]) {
    const result = writes(await call(client, 'update_document', {
      targets: [ {
        _id: occurrences[2]._id,
        values
      } ]
    }));
    assert.equal(result.written.length, 0, JSON.stringify(values));
    assert.equal(result.refused.length, 1, JSON.stringify(values));
    // Some values (a pattern the schema doesn't offer) are turned away by
    // Apostrophe's own checks first, with its own words; ours says why for the rest
    if (values.dateType) {
      assert.match(result.refused[0].message, /series or a several-day event/);
    }
  }
  // And the stored draft is untouched
  const after = await apos.doc.db.findOne({ _id: occurrences[2]._id });
  assert.equal(after.dateType, occurrences[2].dateType);
  assert.equal(after.repeatPattern, occurrences[2].repeatPattern);
});

test('a save that says "this and all after" is refused when it comes through MCP', async () => {
  const manager = apos.doc.getManager(EVENT);
  const draft = await apos.doc.db.findOne({
    type: EVENT,
    title: 'Tools weekly class',
    aposMode: 'draft',
    isClone: true
  });
  const real = users.office;
  const asClaude = body => apos.task.getReq({
    user: {
      ...real,
      role: 'contributor',
      realUser: real
    },
    mode: 'draft',
    body
  });
  const piece = await manager.find(apos.task.getReq({ mode: 'draft' }), { _id: draft._id }).toObject();
  piece.place = 'Everywhere';
  await assert.rejects(manager.update(asClaude({ _seriesScope: 'following' }), piece), /all the dates after one/);
  assert.notEqual((await apos.doc.db.findOne({ _id: draft._id })).place, 'Everywhere');
});

test('the rule is for Claude: the office\'s own editor still changes a series', async () => {
  const manager = apos.doc.getManager(EVENT);
  const draft = await apos.doc.db.findOne({
    type: EVENT,
    title: 'Tools weekly class',
    aposMode: 'draft',
    isClone: true,
    seriesException: { $ne: true }
  });
  const piece = await manager.find(apos.task.getReq({ mode: 'draft' }), { _id: draft._id }).toObject();
  piece.dateType = 'single';
  piece.place = 'Back in the gym';
  await manager.update(apos.task.getReq({
    user: users.office,
    mode: 'draft'
  }), piece);
  assert.equal((await apos.doc.db.findOne({ _id: draft._id })).place, 'Back in the gym');
});
