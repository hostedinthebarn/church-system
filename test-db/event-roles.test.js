// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
//
// LGC-173: a member-editor and a group leader can change events, within
// limits. Everything here goes through the same entry points the site and the
// MCP use, as the signed-in person, and checks the STORED result. Mail is the
// fake sender, so nothing is sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, makeHousehold, makePerson, auditFor
} = require('./helpers.js');
const {
  stubOauth, connect, call, closeAll
} = require('./mcp-client.js');
const { createFakeSender, createMailer } = require('../lib/mail.js');
const site = require('../sites/la-grange/config.js');

let apos;
let sender;
let system;
let people;
let groups;
let users;

const form = (extra = {}) => ({
  title: 'Fellowship supper',
  startDate: '2031-05-04',
  startTime: '18:00',
  endTime: '19:30',
  place: 'Fellowship hall',
  publicEvent: false,
  ...extra
});

const asUser = user => apos.task.getReq({
  user,
  mode: 'draft'
});

async function refused(promise, pattern = /./) {
  try {
    await promise;
  } catch (error) {
    assert.ok([ 'forbidden', 'invalid' ].includes(error.name) || error.message === 'forbidden', `expected a refusal, got ${error.name}: ${error.message}`);
    assert.match(error.data && error.data.message ? error.data.message : error.message, pattern);
    return;
  }
  assert.fail('expected a refusal, but it was allowed');
}

const draftOf = id => apos.doc.db.findOne({
  type: '@apostrophecms/event',
  aposDocId: id,
  aposMode: 'draft'
});

const officeMail = () => sender.outbox().filter(message => message.to === site.tasks.officeAddress);

async function makeGroup(title, groupType, extra = {}) {
  return apos.group.insert(system, {
    ...apos.group.newInstance(),
    title,
    groupType,
    ...extra
  });
}

test.before(async () => {
  sender = createFakeSender();
  apos = await start({
    'church-roles': {},
    'event-office': {},
    '@apostrophecms/mcp': { enabled: true },
    '@apostrophecms/harness': { options: { publishMcp: false } },
    'church-mcp': {},
    'church-signin': {
      options: {
        mail: createMailer({
          sender,
          allowlist: [ '@example.com' ]
        })
      }
    }
  }, { baseUrl: 'http://localhost:3000' });
  system = apos.task.getReq({ mode: 'draft' });
  const home = await makeHousehold(apos, system);
  const mk = (firstName, extra = {}) => makePerson(apos, system, home, {
    firstName,
    lastName: 'Roles',
    email: `${firstName.toLowerCase()}@example.com`,
    ...extra
  });
  people = {
    office: await mk('Office', { officeAdmin: true }),
    editor: await mk('Editor', { eventEditor: true }),
    leaderA: await mk('Leadera'),
    leaderAB: await mk('Leaderab'),
    member: await mk('Plain')
  };
  groups = {
    A: await makeGroup('Men\'s class', 'fellowship', {
      membersIds: [ people.member._id ],
      leadersIds: [ people.leaderA._id, people.leaderAB._id ]
    }),
    B: await makeGroup('Ladies\' class', 'fellowship', { leadersIds: [ people.leaderAB._id ] }),
    C: await makeGroup('Young adults', 'fellowship'),
    S: await makeGroup('Greeters', 'serving')
  };
  const user = (person, role) => ({
    _id: `user-${person._id}`,
    username: `person-${person._id}`,
    title: person.title,
    role,
    personId: person._id
  });
  users = {
    office: user(people.office, 'admin'),
    editor: user(people.editor, 'guest'),
    leaderA: user(people.leaderA, 'guest'),
    leaderAB: user(people.leaderAB, 'guest'),
    member: user(people.member, 'guest')
  };
});
test.after(async () => {
  await closeAll(clients);
  await destroy(apos);
});

const eo = () => apos.eventOffice;
const gid = group => group.aposDocId || group._id;

// ---------- granting ----------

test('only the office grants either permission, and each grant is audited', async () => {
  const fresh = await apos.person.find(system, { _id: people.member._id }).toObject();
  fresh.eventEditor = true;
  // A member, an editor and a leader are all refused, and nothing is written.
  for (const who of [ 'member', 'editor', 'leaderA' ]) {
    const attempt = { ...fresh };
    await refused(apos.person.update(Object.assign(apos.task.getReq({ mode: 'draft' }), { actingUser: users[who] }), attempt));
    assert.notEqual((await apos.doc.db.findOne({ _id: people.member._id })).eventEditor, true);
  }
  const before = (await auditFor(apos, people.member._id)).length;
  await apos.person.update(Object.assign(apos.task.getReq({ mode: 'draft' }), { actingUser: users.office }), fresh);
  const trail = (await auditFor(apos, people.member._id)).slice(before);
  assert.equal(trail.length, 1);
  assert.ok(trail[0].changes.some(c => c.field === 'eventEditor' && c.new === true));
  assert.equal(trail[0].by.username, users.office.username);

  // Removing it is audited too.
  const again = await apos.person.find(system, { _id: people.member._id }).toObject();
  again.eventEditor = false;
  await apos.person.update(Object.assign(apos.task.getReq({ mode: 'draft' }), { actingUser: users.office }), again);
  const last = (await auditFor(apos, people.member._id)).pop();
  assert.ok(last.changes.some(c => c.field === 'eventEditor' && c.new === false));
});

test('leaders can be granted by the office only, and never on a serving group', async () => {
  const group = await apos.group.find(system, { _id: groups.C._id }).toObject();
  group.leadersIds = [ people.member._id ];
  for (const who of [ 'member', 'editor', 'leaderA' ]) {
    await refused(apos.group.update(Object.assign(apos.task.getReq({ mode: 'draft' }), { actingUser: users[who] }), { ...group }));
  }
  assert.deepEqual((await apos.doc.db.findOne({ _id: groups.C._id })).leadersIds || [], []);
  const before = (await auditFor(apos, groups.C._id)).length;
  await apos.group.update(Object.assign(apos.task.getReq({ mode: 'draft' }), { actingUser: users.office }), group);
  const trail = (await auditFor(apos, groups.C._id)).slice(before);
  assert.ok(trail.some(entry => entry.changes.some(c => c.field === 'leadersIds')));
  group.leadersIds = [];
  await apos.group.update(system, group);

  // Serving: refused for everyone, the office and the system included.
  const serving = await apos.group.find(system, { _id: groups.S._id }).toObject();
  serving.leadersIds = [ people.leaderA._id ];
  await refused(apos.group.update(Object.assign(apos.task.getReq({ mode: 'draft' }), { actingUser: users.office }), serving), /serving/i);
  await refused(apos.group.update(system, { ...serving }), /serving/i);
  // And a fellowship group with leaders can't be turned into a serving one.
  const turned = await apos.group.find(system, { _id: groups.A._id }).toObject();
  turned.groupType = 'serving';
  await refused(apos.group.update(system, turned), /serving/i);
});

// ---------- the member-editor ----------

test('a member-editor adds, edits and cancels any event, and it goes live with an audit entry and an email', async () => {
  const mail = officeMail().length;
  const made = await eo().create(asUser(users.editor), form());
  const stored = await draftOf(made.aposDocId);
  assert.equal(stored.title, 'Fellowship supper');
  assert.ok(await apos.doc.db.findOne({
    type: '@apostrophecms/event',
    aposDocId: made.aposDocId,
    aposMode: 'published'
  }), 'goes live at once');
  assert.equal(stored.notifyFacebook, false, 'the Facebook post is never theirs to turn on');
  assert.equal(officeMail().length, mail + 1);
  assert.match(officeMail().pop().text, /Editor Roles|Roles, Editor/);

  await eo().edit(asUser(users.editor), made._id, 'this', form({ title: 'Fellowship supper (moved)' }));
  assert.equal((await draftOf(made.aposDocId)).title, 'Fellowship supper (moved)');
  await eo().setStatus(asUser(users.editor), made._id, 'this', 'cancelled');
  assert.equal((await draftOf(made.aposDocId)).status, 'cancelled');

  const trail = await auditFor(apos, made._id);
  assert.deepEqual(trail.map(entry => entry.action), [ 'create', 'update', 'cancel' ]);
  assert.ok(trail.every(entry => entry.by.username === users.editor.username));
  assert.ok(trail[1].changes.some(c => c.field === 'title' && c.old === 'Fellowship supper' && c.new === 'Fellowship supper (moved)'));
  assert.equal(officeMail().length, mail + 3, 'one email per change');
});

test('a member-editor never reaches people, groups, office notes or directory status', async () => {
  const as = Object.assign(apos.task.getReq({ mode: 'draft' }), { user: { ...users.editor } });
  const person = await apos.person.find(system, { _id: people.member._id }).toObject();
  person.status = 'visitor';
  await refused(apos.person.update(as, person));
  const group = await apos.group.find(system, { _id: groups.C._id }).toObject();
  group.title = 'Renamed';
  await refused(apos.group.update(as, group));
  await refused(apos.officeNote.insert(as, {
    ...apos.officeNote.newInstance(),
    title: 'x'
  }));
  assert.equal((await apos.doc.db.findOne({ _id: people.member._id })).status, 'member');
  assert.equal((await apos.doc.db.findOne({ _id: groups.C._id })).title, 'Young adults');
});

test('neither role can delete, touch a regular service or set the Facebook post', async () => {
  const regular = await eo().create(asUser(users.office), form({
    title: 'Sunday worship',
    regularService: true
  }));
  const plain = await eo().create(asUser(users.office), form({
    title: 'Work day',
    forGroup: gid(groups.A)
  }));
  for (const who of [ 'editor', 'leaderA' ]) {
    const req = asUser(users[who]);
    await refused(eo().remove(req, plain._id, 'this'));
    assert.notEqual((await draftOf(plain.aposDocId)).archived, true);
    await refused(eo().edit(req, regular._id, 'this', form({
      title: 'Sunday worship',
      regularService: true,
      place: 'Elsewhere'
    })));
    await refused(eo().setStatus(req, regular._id, 'this', 'cancelled'));
    await refused(eo().create(req, form({
      regularService: true,
      forGroup: who === 'leaderA' ? gid(groups.A) : ''
    })));
    // Turning the box on for an event that isn't one.
    await refused(eo().edit(req, plain._id, 'this', form({
      title: 'Work day',
      forGroup: gid(groups.A),
      regularService: true
    })));
  }
  assert.equal((await draftOf(regular.aposDocId)).place, 'Fellowship hall');
  assert.notEqual((await draftOf(regular.aposDocId)).status, 'cancelled');
  // The switch itself, through the module the way any route would write it.
  const piece = await apos.event.findOneForEditing(system, { _id: plain._id });
  piece.notifyFacebook = !piece.notifyFacebook;
  const as = Object.assign(apos.task.getReq({ mode: 'draft' }), { actingUser: users.editor });
  await refused(apos.event.update(as, piece));
  await refused(apos.event.update(Object.assign(apos.task.getReq({ mode: 'draft' }), { actingUser: users.leaderA }), { ...piece }));
});

test('both roles can tick publicEvent', async () => {
  const mine = await eo().create(asUser(users.leaderA), form({
    forGroup: gid(groups.A),
    publicEvent: true
  }));
  assert.equal((await draftOf(mine.aposDocId)).publicEvent, true);
  const other = await eo().create(asUser(users.editor), form({ publicEvent: true }));
  assert.equal((await draftOf(other.aposDocId)).publicEvent, true);
});

// ---------- the leader ----------

test('a leader adds events for their own group only, and the group is fixed', async () => {
  // One group: it is filled in for them.
  const made = await eo().create(asUser(users.leaderA), form());
  assert.equal((await draftOf(made.aposDocId)).forGroup, gid(groups.A));
  // Not a group they don't lead, and not church-wide with several groups.
  await refused(eo().create(asUser(users.leaderA), form({ forGroup: gid(groups.B) })));
  await refused(eo().create(asUser(users.leaderA), form({ forGroup: gid(groups.C) })));
  await refused(eo().create(asUser(users.leaderAB), form()), /group/i);
  // A leader of two picks one of their own.
  const picked = await eo().create(asUser(users.leaderAB), form({ forGroup: gid(groups.B) }));
  assert.equal((await draftOf(picked.aposDocId)).forGroup, gid(groups.B));
  // They can edit and cancel it, but not move it to another group.
  await eo().edit(asUser(users.leaderA), made._id, 'this', form({
    place: 'The chapel',
    forGroup: gid(groups.A)
  }));
  assert.equal((await draftOf(made.aposDocId)).place, 'The chapel');
  await refused(eo().edit(asUser(users.leaderA), made._id, 'this', form({ forGroup: '' })));
  await refused(eo().edit(asUser(users.leaderAB), picked._id, 'this', form({ forGroup: gid(groups.A) })));
  await eo().setStatus(asUser(users.leaderA), made._id, 'this', 'cancelled');
  assert.equal((await draftOf(made.aposDocId)).status, 'cancelled');
});

test('a leader cannot edit, cancel or re-group another group\'s event, or a church-wide one', async () => {
  const theirs = await eo().create(asUser(users.leaderAB), form({
    title: 'Ladies lunch',
    forGroup: gid(groups.B)
  }));
  const wide = await eo().create(asUser(users.office), form({ title: 'Church picnic' }));
  for (const event of [ theirs, wide ]) {
    const stored = await draftOf(event.aposDocId);
    await refused(eo().edit(asUser(users.leaderA), event._id, 'this', form({
      title: 'Hijacked',
      forGroup: stored.forGroup || ''
    })));
    await refused(eo().edit(asUser(users.leaderA), event._id, 'this', form({
      title: stored.title,
      forGroup: gid(groups.A)
    })));
    await refused(eo().setStatus(asUser(users.leaderA), event._id, 'this', 'cancelled'));
    const after = await draftOf(event.aposDocId);
    assert.equal(after.title, stored.title);
    assert.equal(after.forGroup || '', stored.forGroup || '');
    assert.notEqual(after.status, 'cancelled');
  }
});

test('a leader sends the notice for their own group only; a member-editor who leads nothing cannot', async () => {
  const own = await eo().create(asUser(users.office), form({
    title: 'Class party',
    forGroup: gid(groups.A)
  }));
  const ladies = await eo().create(asUser(users.office), form({
    title: 'Ladies tea',
    forGroup: gid(groups.B)
  }));
  const before = sender.outbox().length;
  const sent = await eo().notify(asUser(users.leaderA), own._id);
  assert.equal(sent.ok, true);
  assert.ok(sender.outbox().length > before);
  const count = sender.outbox().length;
  await refused(eo().notify(asUser(users.leaderA), ladies._id));
  await refused(eo().notify(asUser(users.editor), own._id));
  assert.equal(sender.outbox().length, count);
});

test('a leader sees their own groups\' members, with what a member sees and nothing more', async () => {
  const viewer = {
    role: 'guest',
    personId: people.leaderA._id,
    householdId: null,
    isAdult: true
  };
  const view = await apos.churchDirectory.groupRosters(viewer);
  assert.deepEqual(view.map(group => group.id), [ gid(groups.A) ]);
  const row = view[0].members[0];
  assert.deepEqual(Object.keys(row).sort(), [ 'cellphone', 'email', 'id', 'name' ]);
  assert.equal(await apos.churchDirectory.groupRoster(viewer, gid(groups.B)), null, 'not their group');
  assert.equal(await apos.churchDirectory.groupRoster({
    ...viewer,
    personId: people.member._id
  }, gid(groups.A)), null);
});

// ---------- the MCP ----------

const clients = [];
const draftId = async aposDocId => (await draftOf(aposDocId))._id;

test('Claude, connected as a leader or member-editor, has that person\'s exact limits', async () => {
  stubOauth(apos, {
    office: users.office,
    editor: users.editor,
    leaderA: users.leaderA,
    member: users.member
  });
  // A plain member may not connect at all
  await assert.rejects(connect(apos, 'member', clients), /403|may not work on content/i);

  const own = await eo().create(asUser(users.office), form({
    title: 'Class night',
    forGroup: gid(groups.A)
  }));
  const ladies = await eo().create(asUser(users.office), form({
    title: 'Ladies night',
    forGroup: gid(groups.B)
  }));
  const regular = await eo().create(asUser(users.office), form({
    title: 'Sunday class',
    regularService: true
  }));
  const update = async (who, doc, values) => {
    const result = await call(await connect(apos, who, clients), 'update_document', {
      targets: [ {
        _id: await draftId(doc.aposDocId),
        values
      } ]
    });
    assert.equal(result.error, false, result.text);
    return result.json;
  };
  const mail = officeMail().length;

  // A leader changes their own group's event, as a draft, and the office hears.
  const moved = await update('leaderA', own, { place: 'Room 4' });
  assert.equal(moved.written.length, 1, JSON.stringify(moved));
  assert.equal((await draftOf(own.aposDocId)).place, 'Room 4');
  assert.equal(officeMail().length, mail + 1);
  assert.equal((await auditFor(apos, own._id)).pop().by.username, users.leaderA.username);

  // Not another group's, a regular service, or the Facebook and regular-service switches.
  for (const [ doc, values ] of [
    [ ladies, { place: 'x' } ],
    [ regular, { place: 'x' } ],
    [ own, { notifyFacebook: false } ],
    [ own, { regularService: true } ]
  ]) {
    const refusal = await update('leaderA', doc, values);
    assert.equal(refusal.written.length, 0, JSON.stringify(values));
    assert.equal(refusal.refused.length, 1, JSON.stringify(values));
  }
  assert.equal((await draftOf(ladies.aposDocId)).place === 'x', false);

  // A new event from a leader is for their group, and never the Facebook post.
  const created = await call(await connect(apos, 'leaderA', clients), 'create_piece', {
    type: '@apostrophecms/event',
    title: 'Made by Claude',
    values: {
      startDate: '2031-06-01',
      startTime: '10:00',
      endTime: '11:00',
      place: 'Room 2',
      publicEvent: false,
      notifyFacebook: true
    }
  });
  assert.equal(created.error, false, created.text);
  assert.equal(created.json.written.length, 1, created.text);
  const made = await apos.doc.db.findOne({
    type: '@apostrophecms/event',
    title: 'Made by Claude',
    aposMode: 'draft'
  });
  assert.equal(made.forGroup, gid(groups.A));
  assert.equal(made.notifyFacebook, false);

  // A member-editor takes any ordinary event but not a regular service.
  const lobby = await update('editor', ladies, { place: 'Lobby' });
  assert.equal(lobby.written.length, 1, JSON.stringify(lobby));
  assert.equal((await draftOf(ladies.aposDocId)).place, 'Lobby');
  const refusedRegular = await update('editor', regular, { place: 'x' });
  assert.equal(refusedRegular.written.length, 0);
  assert.equal(refusedRegular.refused.length, 1);

  // Still capped: nothing outside events, and no publish tool.
  const { tools } = await (await connect(apos, 'leaderA', clients)).listTools();
  assert.equal(tools.some(tool => /publish|delete/.test(tool.name)), false);
  const home = await apos.doc.db.findOne({
    type: '@apostrophecms/home-page',
    aposMode: 'draft'
  });
  if (home) {
    const result = await call(await connect(apos, 'leaderA', clients), 'update_document', {
      targets: [ {
        _id: home._id,
        values: { title: 'Hacked' }
      } ]
    });
    assert.equal(result.json.written.length, 0, result.text);
    assert.equal((await apos.doc.db.findOne({ _id: home._id })).title === 'Hacked', false);
  }
});

test('every change by these roles is audited and mailed to the office address from the site config', async () => {
  assert.match(site.tasks.officeAddress, /@/);
  const before = officeMail().length;
  const made = await eo().create(asUser(users.leaderA), form({ title: 'Audit me' }));
  await eo().setStatus(asUser(users.leaderA), made._id, 'this', 'cancelled');
  const trail = await auditFor(apos, made._id);
  assert.equal(trail.length, 2);
  assert.equal(officeMail().length, before + 2);
  const [ message ] = officeMail().slice(-1);
  assert.match(message.subject, /Audit me/);
  assert.equal(message.to, site.tasks.officeAddress);
});

test('a failed office email never blocks the save', async () => {
  const mailer = apos.churchSignin.mailer;
  const send = mailer.send;
  mailer.send = async () => {
    throw new Error('mail is down');
  };
  try {
    const made = await eo().create(asUser(users.editor), form({ title: 'Mail down' }));
    assert.equal((await draftOf(made.aposDocId)).title, 'Mail down');
  } finally {
    mailer.send = send;
  }
});
