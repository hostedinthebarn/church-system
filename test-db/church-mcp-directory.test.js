// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
//
// LGC-208, part 3: directory_search, the tool that handles people's details. It shows
// names, households and serving roles and nothing else, only the directory's own
// listing, only to the office, only on demo data, and it keeps no record of what was
// searched for. Real MCP client, real route, real cap.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, makeHousehold, makePerson
} = require('./helpers.js');
const {
  stubOauth, connect, call, closeAll
} = require('./mcp-client.js');
const demo = require('../lib/demo-data.js');

const DEMO_REFUSAL = 'The member tools work only on demo data, and this site\'s data is not marked as demo.';
const OFFICE_REFUSAL = 'Only the office can use this tool.';

// Made-up values that must never come out of a search
const SECRETS = [
  '777 Sentinel Street', 'Sentineltown', '79999', '555-0100-SENT',
  'sentinel.person', '555-0199-SENT', '1971-07-07', 'sentinel.hidden@example.com'
];

let apos;
let system;
let role;
const users = {};
const clients = [];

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

  const home = (title, extra = {}) => makeHousehold(apos, system, {
    title,
    // Otherwise the household is named from its members
    autoName: false,
    address: {
      street: '777 Sentinel Street',
      city: 'Sentineltown',
      state: 'TX',
      zip: '79999'
    },
    homePhone: '555-0100-SENT',
    ...extra
  });
  let count = 0;
  const nextEmail = () => {
    count += 1;
    return `sentinel.person.${count}@example.com`;
  };
  const person = (household, firstName, lastName, extra = {}) => {
    const values = {
      firstName,
      lastName,
      email: nextEmail(),
      cellphone: '555-0199-SENT',
      dateOfBirth: '1971-07-07',
      ...extra
    };
    return makePerson(apos, system, household, values);
  };

  const andersons = await home('Qwerty Anderson household');
  const jose = await person(andersons, 'José', 'Qwerty', {
    preferredName: 'Pepe',
    otherSigninEmails: 'sentinel.hidden@example.com'
  });
  const mary = await person(andersons, 'Mary', 'Qwerty');
  const brooks = await home('Qwerty Brooks household');
  await person(brooks, 'Pat', 'Brooksq');
  await person(brooks, 'Vera', 'Visitorq', { status: 'visitor' });
  await person(brooks, 'Ina', 'Inactiveq', { inactiveReason: 'moved' });
  const optedOut = await home('Qwerty Optout household', { directoryOptOut: true });
  await person(optedOut, 'Olive', 'Optoutq');
  const accent = await home('Accentq household');
  await person(accent, 'Zoë', 'Accentq');
  const unique = await home('Zyxwvu household');
  await person(unique, 'Zed', 'Zyxwvu');

  // Mary serves in a role of the demo's
  role = await apos.doc.db.findOne({ type: 'serving-role' });
  const group = await apos.group.find(system, { _id: role.groupIds[0] }).toObject();
  // Membership is the group's `_members` relationship; `membersIds` follows on save
  group._members = [ ...(group._members || []), { _id: mary._id } ];
  await apos.group.update(system, group);
  const stored = await apos.doc.db.findOne({ _id: group._id });
  assert.equal(stored.membersIds.includes(mary._id), true);

  const office = await person(await home('Office household'), 'Officer', 'Directoryq', { officeAdmin: true });
  const editor = await person(await home('Editor household'), 'Editor', 'Directoryq', {
    eventEditor: true,
    email: 'directoryeditor@example.com'
  });
  const user = (who, kind) => ({
    _id: `user-${who._id}`,
    username: `person-${who._id}`,
    title: who.title,
    role: kind,
    personId: who._id
  });
  users.office = user(office, 'admin');
  users.editor = user(editor, 'guest');
  stubOauth(apos, users);
  assert.ok(jose && mary);
});

test.after(async () => {
  await closeAll(clients);
  await destroy(apos);
});

const as = who => connect(apos, who, clients);
const search = async (who, args) => call(await as(who), 'directory_search', args);

// ---------- what it finds, and how ----------

test('it finds households by a name, and says who is in each and what they serve in', async () => {
  const result = await search('office', { query: 'qwerty anderson' });
  assert.equal(result.error, false, result.text);
  assert.equal(result.json.total, 1);
  assert.equal(result.json.truncated, false);
  const [ household ] = result.json.households;
  assert.equal(household.household, 'Qwerty Anderson household');
  assert.deepEqual(household.people.map(person => person.name), [ 'Pepe Qwerty', 'Mary Qwerty' ]);
  assert.deepEqual(household.people[0].servingRoles, []);
  assert.deepEqual(household.people[1].servingRoles, [ role.title ]);
  // Only these two things per person, only these two per household
  assert.deepEqual(Object.keys(household).sort(), [ 'household', 'people' ]);
  assert.deepEqual(Object.keys(household.people[0]).sort(), [ 'name', 'servingRoles' ]);
});

test('every word must match, accents and capitals do not matter, and a serving role finds the people in it', async () => {
  // It matches what it shows: Zoë, and Pepe (José's preferred name), not José
  assert.equal((await search('office', { query: 'ZOE' })).json.total, 1);
  assert.equal((await search('office', { query: 'zoë accentq' })).json.total, 1);
  assert.equal((await search('office', { query: 'jose' })).json.total, 0);
  assert.equal((await search('office', { query: 'pepe anderson' })).json.total, 1);
  assert.equal((await search('office', { query: 'mary brooks' })).json.total, 0);
  const byRole = await search('office', { query: `qwerty ${role.title}` });
  assert.equal(byRole.json.total, 1);
  assert.equal(byRole.json.households[0].household, 'Qwerty Anderson household');
  // Nothing asked: the whole directory, up to the limit
  const all = await search('office', {});
  assert.equal(all.error, false, all.text);
  assert.equal(all.json.total > 3, true);
  assert.equal(all.json.households.length <= 20, true);
});

test('it follows the directory\'s own listing: no visitors, no one inactive, no household that left', async () => {
  const brooks = await search('office', { query: 'brooks' });
  assert.deepEqual(brooks.json.households.map(item => item.household), [ 'Qwerty Brooks household' ]);
  assert.deepEqual(brooks.json.households[0].people.map(person => person.name), [ 'Pat Brooksq' ]);
  for (const hidden of [ 'Visitorq', 'Inactiveq', 'Optout', 'Optoutq' ]) {
    assert.equal((await search('office', { query: hidden })).json.total, 0, hidden);
  }
});

test('limit trims the list and says so', async () => {
  const some = await search('office', {
    query: 'qwerty',
    limit: 1
  });
  assert.equal(some.json.households.length, 1);
  assert.equal(some.json.truncated, true);
  assert.equal(some.json.total, 2);
  const both = await search('office', {
    query: 'qwerty',
    limit: 2
  });
  assert.equal(both.json.truncated, false);
  for (const args of [ { limit: 0 }, { limit: 51 }, { query: 'x'.repeat(101) }, { everything: true }, { query: 5 } ]) {
    assert.equal((await search('office', args)).error, true, JSON.stringify(args));
  }
});

// ---------- what it never shows ----------

test('no address, phone, email or date of birth comes out, however it is asked', async () => {
  const asks = [ {}, { query: 'qwerty' }, { query: 'anderson' }, { query: 'sentinel' }, { query: '555' }, { query: '1971' },
    { query: 'sentineltown' }, { query: 'example.com' }, { query: '777' }, { limit: 50 } ];
  for (const args of asks) {
    const result = await search('office', args);
    for (const secret of SECRETS) {
      assert.equal(result.text.includes(secret), false, `${secret} came out of ${JSON.stringify(args)}`);
    }
  }
  // And searching for one finds nothing: they are not in what it looks at
  for (const secret of [ '777 Sentinel', 'Sentineltown', '555-0100-SENT', 'sentinel.person', '1971-07-07' ]) {
    assert.equal((await search('office', { query: secret })).json.total, 0, secret);
  }
});

test('the contact details are not even loaded: what the search reads has only names and links', async () => {
  const seen = [];
  const real = apos.doc.getManager.bind(apos.doc);
  apos.doc.getManager = type => {
    const manager = real(type);
    // Some callers ask about types the site does not have
    if (!manager) {
      return manager;
    }
    return new Proxy(manager, {
      get(target, property) {
        if (property !== 'find') {
          const value = target[property];
          return typeof value === 'function' ? value.bind(target) : value;
        }
        return (...args) => {
          const cursor = target.find(...args);
          const toArray = cursor.toArray.bind(cursor);
          cursor.toArray = async () => {
            const docs = await toArray();
            seen.push(...docs.map(doc => ({
              type,
              keys: Object.keys(doc)
            })));
            return docs;
          };
          return cursor;
        };
      }
    });
  };
  try {
    const result = await search('office', { query: 'qwerty' });
    assert.equal(result.error, false, result.text);
  } finally {
    apos.doc.getManager = real;
  }
  assert.equal(seen.some(item => item.type === 'person'), true);
  assert.equal(seen.some(item => item.type === 'household'), true);
  const never = [ 'email', 'cellphone', 'dateOfBirth', 'address', 'homePhone', 'hiddenFields', 'otherSigninEmails', 'baptismDate' ];
  for (const item of seen) {
    for (const key of never) {
      assert.equal(item.keys.includes(key), false, `${item.type} was loaded with ${key}`);
    }
  }
});

// ---------- who may, and where ----------

test('a member-editor is refused, and sees none of it', async () => {
  const result = await search('editor', { query: 'qwerty' });
  assert.equal(result.error, true);
  assert.equal(result.text.includes(OFFICE_REFUSAL), true, result.text);
  assert.equal(result.text.includes('Qwerty'), false);
});

test('on a site whose data is not demo data it refuses, and shows nothing', async () => {
  const demoModule = apos.modules['church-demo'];
  const was = demoModule.options.enabled;
  demoModule.options.enabled = false;
  try {
    const result = await search('office', { query: 'qwerty' });
    assert.equal(result.error, true);
    assert.equal(result.text.includes(DEMO_REFUSAL), true, result.text);
    assert.equal(result.text.includes('Qwerty'), false);
  } finally {
    demoModule.options.enabled = was;
  }
});

// ---------- the trail ----------

test('every search is on the audit trail, and what was searched for is not', async () => {
  const before = await apos.churchAudit.collection.countDocuments({ recordTitle: 'Claude: directory_search' });
  await search('office', { query: 'zyxwvu' });
  await search('office', { query: 'zyxwvu' });
  await search('office', { query: 'something else entirely' });
  await search('editor', { query: 'zyxwvu' });
  const entries = (await apos.churchAudit.collection
    .find({ recordTitle: 'Claude: directory_search' }).sort({ at: 1 }).toArray()).slice(before);
  assert.equal(entries.length, 4);
  for (const entry of entries) {
    assert.equal(entry.action, 'mcp-tool');
    assert.equal(JSON.stringify(entry).toLowerCase().includes('zyxwvu'), false);
    assert.equal(JSON.stringify(entry).includes('something else'), false);
  }
  assert.equal(entries[0].by.title, users.office.title);
  assert.equal(entries[0].changes[0].new, 'ok');
  // The same search hashes the same, another does not
  assert.equal(entries[0].changes[1].new, entries[1].changes[1].new);
  assert.notEqual(entries[0].changes[1].new, entries[2].changes[1].new);
  // The refusal is on the trail too, as the person's
  assert.match(entries[3].changes[0].new, /^refused: Only the office/);
  assert.equal(entries[3].by.title, users.editor.title);
});
