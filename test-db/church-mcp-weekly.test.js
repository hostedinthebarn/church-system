// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
//
// LGC-208, part 2: the office's weekly jobs on Apostrophe's MCP server: the bulletin's
// boxes, starting a week, the servers roster and the task list. They act with the
// signed-in person's own authority, so each is tested as the office and as someone
// who is not. Real MCP client, real route, real cap.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, makeHousehold, makePerson
} = require('./helpers.js');
const {
  stubOauth, connect, call, closeAll
} = require('./mcp-client.js');
const demo = require('../lib/demo-data.js');
const rules = require('../lib/rules.js');

const DEMO_REFUSAL = 'The member tools work only on demo data, and this site\'s data is not marked as demo.';
const OFFICE_REFUSAL = 'Only the office can use this tool.';

let apos;
let system;
const users = {};
const clients = [];

const addDays = (iso, days) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
// Sundays well ahead, so nothing here meets the seeded weeks
const sunday = rules.bulletinSunday();
const week = n => addDays(sunday, 70 + (7 * n));

test.before(async () => {
  apos = await start({
    'church-roles': {},
    'event-office': {},
    'church-mcp': {},
    '@apostrophecms/mcp': { enabled: true },
    '@apostrophecms/harness': { options: { publishMcp: false } }
  }, { baseUrl: 'http://localhost:3000' });
  system = apos.task.getReq({ mode: 'draft' });
  await demo.seed(apos, {
    full: true,
    reset: true
  });
  const household = await makeHousehold(apos, system, { title: 'Weekly household' });
  const editor = await makePerson(apos, system, household, {
    firstName: 'Weeklyeditor',
    lastName: 'Tools',
    email: 'weeklyeditor@example.com',
    eventEditor: true
  });
  users.office = {
    _id: 'user-weekly-office',
    username: 'weekly-office',
    title: 'Weekly Office',
    role: 'admin'
  };
  users.editor = {
    _id: `user-${editor._id}`,
    username: `person-${editor._id}`,
    title: editor.title,
    role: 'guest',
    personId: editor._id
  };
  stubOauth(apos, users);
});

test.after(async () => {
  await closeAll(clients);
  await destroy(apos);
});

const as = who => connect(apos, who, clients);
const bulletinDoc = weekOf => apos.doc.db.findOne({
  type: 'bulletin',
  weekOf
});

// ---------- who and where ----------

const WEEKLY = [
  'bulletin_get_week', 'bulletin_update_draft', 'bulletin_prefill_week',
  'roster_gaps', 'roster_draft_next_month',
  'tasks_this_week', 'task_add', 'task_tick', 'task_untick'
];

test('the weekly tools are Claude\'s alone, and none of them can publish, sign off or print', () => {
  const names = door => apos.aposHarness.getDoorTools(door).map(tool => tool.name);
  for (const name of WEEKLY) {
    assert.equal(names('mcp').includes(name), true, `${name} on mcp`);
    assert.equal(names('assistant').includes(name), false, `${name} on assistant`);
    assert.equal(/sign|publish|print|status/i.test(name), false, `${name} must not be able to sign off or publish`);
  }
});

const ASKS = {
  bulletin_get_week: {},
  bulletin_update_draft: {
    weekOf: week(0),
    fields: { devotional: 'Nope' }
  },
  bulletin_prefill_week: { weekOf: week(0) },
  roster_gaps: { month: '2031-04' },
  roster_draft_next_month: { month: '2031-04' },
  tasks_this_week: {},
  task_add: { title: 'Nope' },
  task_tick: { id: 'nope' },
  task_untick: { id: 'nope' }
};

test('someone who is not the office is refused every one of them, and nothing is written', async () => {
  const client = await as('editor');
  for (const name of WEEKLY) {
    const result = await call(client, name, ASKS[name]);
    assert.equal(result.error, true, name);
    assert.equal(result.text.includes(OFFICE_REFUSAL), true, `${name}: ${result.text}`);
  }
  assert.equal(await bulletinDoc(week(0)), null);
  assert.equal(await apos.doc.db.countDocuments({
    type: 'roster',
    month: '2031-04'
  }), 0);
  assert.equal(await apos.doc.db.countDocuments({
    type: 'bulletin',
    weekOf: week(0)
  }), 0);
  // The refusals are on the trail, as the person's
  const refused = await apos.churchAudit.collection.find({
    recordTitle: 'Claude: bulletin_update_draft',
    'changes.0.new': /^refused/
  }).toArray();
  assert.equal(refused.length >= 1, true);
});

// ---------- the bulletin ----------

test('bulletin_get_week reads a week, and says there is none', async () => {
  const client = await as('office');
  const none = await call(client, 'bulletin_get_week', { weekOf: week(1) });
  assert.equal(none.error, false, none.text);
  assert.equal(none.json.exists, false);
  assert.equal(none.json.weekOf, week(1));
  assert.equal(none.json.status, null);
  assert.deepEqual(none.json.draftedByClaude, []);

  // Left out, it is the church's coming Sunday
  const coming = await call(client, 'bulletin_get_week', {});
  assert.equal(coming.json.weekOf, sunday);

  for (const args of [ { weekOf: '2031-02-31' }, { weekOf: 'next Sunday' }, { everything: true } ]) {
    assert.equal((await call(client, 'bulletin_get_week', args)).error, true, JSON.stringify(args));
  }
});

test('bulletin_update_draft saves the boxes as a draft, flagged as Claude\'s, and nothing more', async () => {
  const client = await as('office');
  const saved = await call(client, 'bulletin_update_draft', {
    weekOf: week(2),
    fields: {
      devotional: 'A short thought.\n\n- one\n- two',
      figures: 'Attendance 112'
    }
  });
  assert.equal(saved.error, false, saved.text);
  assert.equal(saved.json.status, 'draft');
  assert.deepEqual(saved.json.changed.sort(), [ 'devotional', 'figures' ]);
  assert.match(saved.json.note, /signs the bulletin off/);
  assert.equal(saved.json.fields.devotional.startsWith('A short thought.'), true);
  assert.deepEqual(saved.json.draftedByClaude.sort(), [ 'devotional', 'figures' ]);

  const stored = await bulletinDoc(week(2));
  assert.equal(stored.status, 'draft');
  assert.equal(stored.title, `Bulletin ${week(2)}`);
  assert.deepEqual(stored.drafted.map(item => item.field).sort(), [ 'devotional', 'figures' ]);

  // A second save changes only what it names, and the status stays draft
  const more = await call(client, 'bulletin_update_draft', {
    weekOf: week(2),
    fields: { announcements: 'Potluck after worship.' }
  });
  assert.equal(more.error, false, more.text);
  const after = await bulletinDoc(week(2));
  assert.equal(after.devotional, stored.devotional);
  assert.equal(after.announcements, 'Potluck after worship.');
  assert.equal(after.status, 'draft');
  assert.equal(await apos.doc.db.countDocuments({
    type: 'bulletin',
    weekOf: week(2)
  }), 1);

  // And what it read back is what is stored
  const read = await call(client, 'bulletin_get_week', { weekOf: week(2) });
  assert.equal(read.json.fields.announcements, 'Potluck after worship.');
  assert.equal(read.json.aposDocId, after.aposDocId);
});

test('bulletin_update_draft refuses what it may not do', async () => {
  const client = await as('office');
  const before = await apos.doc.db.countDocuments({ type: 'bulletin' });
  for (const args of [
    // the status, the sign-off and the event ticks are not boxes
    {
      weekOf: week(3),
      fields: { status: 'signedOff' }
    },
    {
      weekOf: week(3),
      fields: { eventChoices: [] }
    },
    {
      weekOf: week(3),
      fields: {}
    },
    { weekOf: week(3) },
    {
      weekOf: week(3),
      fields: { devotional: 'x'.repeat(10001) }
    },
    {
      weekOf: week(3),
      fields: { figuresDate: '2031-02-31' }
    },
    {
      weekOf: '2031-02-31',
      fields: { devotional: 'x' }
    },
    {
      weekOf: week(3),
      fields: { devotional: 'x' },
      aposDocId: 'someone-elses'
    }
  ]) {
    assert.equal((await call(client, 'bulletin_update_draft', args)).error, true, JSON.stringify(args).slice(0, 80));
  }
  // A bulletin is for a Sunday
  const monday = await call(client, 'bulletin_update_draft', {
    weekOf: addDays(week(3), 1),
    fields: { devotional: 'x' }
  });
  assert.equal(monday.error, true);
  assert.match(monday.text, /for a Sunday/);
  assert.equal(await apos.doc.db.countDocuments({ type: 'bulletin' }), before);
});

test('a bulletin that is signed off or printed is refused, and left exactly as it is', async () => {
  const client = await as('office');
  await call(client, 'bulletin_update_draft', {
    weekOf: week(4),
    fields: { devotional: 'Before sign-off.' }
  });
  for (const status of [ 'signedOff', 'printed' ]) {
    await apos.doc.db.updateOne({
      type: 'bulletin',
      weekOf: week(4)
    }, { $set: { status } });
    const result = await call(client, 'bulletin_update_draft', {
      weekOf: week(4),
      fields: { devotional: 'After sign-off.' }
    });
    assert.equal(result.error, true, status);
    assert.match(result.text, /already signed off or printed/);
    const stored = await bulletinDoc(week(4));
    assert.equal(stored.devotional, 'Before sign-off.');
    assert.equal(stored.status, status);
  }
});

test('bulletin_prefill_week starts a draft week for the person building it', async () => {
  const client = await as('office');
  const result = await call(client, 'bulletin_prefill_week', { weekOf: week(5) });
  assert.equal(result.error, false, result.text);
  assert.equal(result.json.weekOf, week(5));
  assert.equal(result.json.created, true);
  assert.equal(result.json.status, 'draft');
  assert.equal(result.json.readyToSignOff, false);
  assert.equal(Array.isArray(result.json.forAPersonToWrite), true);
  assert.equal((await bulletinDoc(week(5))).status, 'draft');

  // Left out, the week is the church's coming Sunday
  const coming = await call(client, 'bulletin_prefill_week', {});
  if (!coming.error) {
    assert.equal(coming.json.weekOf, sunday);
  } else {
    assert.match(coming.text, /already signed off or printed/);
  }

  // A bulletin that is signed off is refused
  await apos.doc.db.updateOne({
    type: 'bulletin',
    weekOf: week(5)
  }, { $set: { status: 'signedOff' } });
  const again = await call(client, 'bulletin_prefill_week', { weekOf: week(5) });
  assert.equal(again.error, true);
  assert.match(again.text, /already signed off or printed/);
  assert.equal((await bulletinDoc(week(5))).status, 'signedOff');

  // Not a Sunday
  const monday = await call(client, 'bulletin_prefill_week', { weekOf: addDays(week(6), 1) });
  assert.equal(monday.error, true);
  assert.match(monday.text, /for a Sunday/);
});

// ---------- the servers roster, on demo data only ----------

test('the roster tools refuse on a site whose data is not demo data', async () => {
  const demoModule = apos.modules['church-demo'];
  const was = demoModule.options.enabled;
  demoModule.options.enabled = false;
  try {
    const client = await as('office');
    for (const name of [ 'roster_gaps', 'roster_draft_next_month' ]) {
      const result = await call(client, name, { month: '2031-04' });
      assert.equal(result.error, true, name);
      assert.equal(result.text.includes(DEMO_REFUSAL), true, `${name}: ${result.text}`);
    }
    assert.equal(await apos.doc.db.countDocuments({
      type: 'roster',
      month: '2031-04'
    }), 0);
  } finally {
    demoModule.options.enabled = was;
  }
});

test('roster_gaps lists what is wrong in a month, saved or suggested', async () => {
  const client = await as('office');
  const suggested = await call(client, 'roster_gaps', { month: '2031-04' });
  assert.equal(suggested.error, false, suggested.text);
  assert.equal(suggested.json.month, '2031-04');
  assert.match(suggested.json.source, /suggested/);
  assert.equal(suggested.json.count, suggested.json.gaps.length);
  assert.equal(await apos.doc.db.countDocuments({
    type: 'roster',
    month: '2031-04'
  }), 0);
  for (const args of [ { month: '2031-13' }, { month: 'April' }, { year: 2031 } ]) {
    assert.equal((await call(client, 'roster_gaps', args)).error, true, JSON.stringify(args));
  }
});

test('roster_draft_next_month saves a draft, publishes nothing, and will not overwrite', async () => {
  const client = await as('office');
  const result = await call(client, 'roster_draft_next_month', { month: '2031-04' });
  assert.equal(result.error, false, result.text);
  assert.equal(result.json.month, '2031-04');
  assert.equal(result.json.status, 'draft');
  assert.equal(result.json.filled + result.json.empty > 0, true);
  assert.equal(Array.isArray(result.json.problems), true);
  const stored = await apos.doc.db.findOne({
    type: 'roster',
    month: '2031-04'
  });
  assert.equal(stored.status, 'draft');
  assert.equal(stored.aposDocId, result.json.aposDocId);
  const saved = await call(client, 'roster_gaps', { month: '2031-04' });
  assert.match(saved.json.source, /saved draft roster/);

  const again = await call(client, 'roster_draft_next_month', { month: '2031-04' });
  assert.equal(again.error, true);
  assert.match(again.text, /already a draft roster for 2031-04/);
  assert.equal(await apos.doc.db.countDocuments({
    type: 'roster',
    month: '2031-04'
  }), 1);
});

// ---------- the task list ----------

test('the office reads the week\'s tasks, adds one, ticks it and unticks it, as themselves', async () => {
  const client = await as('office');
  const list = await call(client, 'tasks_this_week', {});
  assert.equal(list.error, false, list.text);
  assert.equal(typeof list.json.weekStart, 'string');
  assert.equal(list.json.open, list.json.items.filter(item => !item.done).length);
  assert.equal(Array.isArray(list.json.people), true);

  const added = await call(client, 'task_add', {
    title: 'Weekly tools one-off',
    day: 'friday'
  });
  assert.equal(added.error, false, added.text);
  assert.equal(added.json.title, 'Weekly tools one-off');
  assert.equal(added.json.kind, 'one-off');

  const ticked = await call(client, 'task_tick', { id: added.json.id });
  assert.equal(ticked.error, false, ticked.text);
  assert.equal(ticked.json.done, true);
  // Under the name of the person who signed in
  assert.match(String(ticked.json.doneBy), /Weekly Office/);

  const unticked = await call(client, 'task_untick', { id: added.json.id });
  assert.equal(unticked.error, false, unticked.text);
  assert.equal(unticked.json.done, false);
  const after = await call(client, 'tasks_this_week', {});
  assert.equal(after.json.items.find(item => item.id === added.json.id).done, false);
});

test('the task tools refuse a task that is not there, and what they are not given', async () => {
  const client = await as('office');
  for (const name of [ 'task_tick', 'task_untick' ]) {
    const missing = await call(client, name, { id: 'no-such-task' });
    assert.equal(missing.error, true, name);
    assert.match(missing.text, /No such task/, name);
    assert.equal((await call(client, name, {})).error, true, name);
    assert.equal((await call(client, name, {
      id: 'x',
      weekStart: '2020-01-06'
    })).error, true, name);
  }
  for (const args of [
    {},
    { title: '' },
    { title: 'x'.repeat(201) },
    {
      title: 'x',
      by: 'someone else'
    }
  ]) {
    assert.equal((await call(client, 'task_add', args)).error, true, JSON.stringify(args).slice(0, 60));
  }
});

// ---------- the trail ----------

test('every weekly call is on the audit trail as the person it acted for', async () => {
  for (const name of WEEKLY) {
    const entries = await apos.churchAudit.collection.find({ recordTitle: `Claude: ${name}` }).toArray();
    assert.equal(entries.length >= 1, true, name);
    for (const entry of entries) {
      assert.equal(entry.action, 'mcp-tool');
      assert.match(entry.changes[1].new, /^[0-9a-f]{64}$/);
      assert.equal(typeof entry.by.title, 'string');
    }
  }
});
