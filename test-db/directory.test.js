// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
// The directory's edits on the demo households, through the module's own
// methods: who may edit, what is written, and what the audit trail says.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, auditFor
} = require('./helpers.js');
const directory = require('../lib/directory.js');
const rules = require('../lib/rules.js');

let apos;
let mod;
let snapshot;

const find = (key, last) => snapshot.people.find(person => person.firstName === key && person.lastName === last);

test.before(async () => {
  apos = await start();
  mod = apos.churchDirectory;
  await mod.seedDemo({ reset: true });
  snapshot = await mod.snapshot();
});
test.after(async () => {
  await destroy(apos);
});

function memberViewer(person) {
  return {
    role: 'guest',
    personId: person._id,
    householdId: directory.householdIdOf(person),
    isAdult: true
  };
}
const officeViewer = {
  role: 'admin',
  personId: null,
  householdId: null,
  isAdult: true
};

// What the edit form would post for one household, with changes on top.
function post(context, extra = {}) {
  const body = {
    street: context.household.address.street,
    city: context.household.address.city,
    state: context.household.address.state,
    zip: context.household.address.zip,
    homePhone: context.household.homePhone || ''
  };
  for (const person of context.people) {
    const prefix = `p.${person._id}.`;
    Object.assign(body, {
      [`${prefix}firstName`]: person.firstName,
      [`${prefix}lastName`]: person.lastName,
      [`${prefix}preferredName`]: person.preferredName || '',
      [`${prefix}dateOfBirth`]: person.dateOfBirth,
      [`${prefix}email`]: person.email || '',
      [`${prefix}cellphone`]: person.cellphone || ''
    });
    for (const name of person.hiddenFields || []) {
      body[`${prefix}hide.${name}`] = 'on';
    }
  }
  return {
    ...body,
    ...extra
  };
}

async function save(viewer, user, householdId, bodyFor) {
  const context = await mod.editContext(viewer, householdId);
  assert.ok(context, 'the viewer may edit this household');
  const patch = directory.parseHouseholdEdit({
    body: bodyFor(context),
    household: context.household,
    people: context.people,
    office: context.office,
    today: context.today,
    groups: context.groups
  });
  assert.deepEqual(patch.errors, []);
  const count = await mod.applyEdit({ user }, context, patch);
  return {
    context,
    count
  };
}

test('a form posted back unchanged writes nothing and adds no audit entry', async () => {
  const sam = find('Sam', 'Sample');
  const householdId = directory.householdIdOf(sam);
  const before = (await auditFor(apos, householdId)).length;
  const { count } = await save(memberViewer(sam), {
    _id: 'u',
    title: 'Sample, Sam'
  }, householdId, post);
  assert.equal(count, 0);
  assert.equal((await auditFor(apos, householdId)).length, before);
});

test('a member changes their street; the trail names them and shows only the real change', async () => {
  const sam = find('Sam', 'Sample');
  const householdId = directory.householdIdOf(sam);
  const { count } = await save(memberViewer(sam), {
    _id: 'u1',
    title: 'Sample, Sam'
  }, householdId,
  context => post(context, { street: '1 New Street' }));
  assert.equal(count, 1);
  const entries = await auditFor(apos, householdId);
  const last = entries[entries.length - 1];
  assert.equal(last.action, 'update');
  assert.equal(last.by.title, 'Sample, Sam');
  assert.deepEqual(last.changes.map(change => change.field), [ 'address' ]);
  assert.equal(last.changes[0].new.street, '1 New Street');
  assert.equal(last.changes[0].old.street, '412 N Sample St');
  // Saving the same address again is not a change, even though Apostrophe has
  // since added its own bookkeeping to the stored object.
  const again = await save(memberViewer(sam), {
    _id: 'u1',
    title: 'Sample, Sam'
  }, householdId,
  context => post(context, { street: '1 New Street' }));
  assert.equal(again.count, 0);
  assert.equal((await auditFor(apos, householdId)).length, entries.length);
});

test('a member changing a person is recorded on that person, and the hidden box sticks', async () => {
  const sam = find('Sam', 'Sample');
  const householdId = directory.householdIdOf(sam);
  await save(memberViewer(sam), {
    _id: 'u1',
    title: 'Sample, Sam'
  }, householdId,
  context => post(context, {
    [`p.${sam._id}.cellphone`]: '(979) 555-0199',
    [`p.${sam._id}.hide.email`]: 'on'
  }));
  const fresh = (await mod.snapshot()).people.find(person => person._id === sam._id);
  assert.equal(fresh.cellphone, '(979) 555-0199');
  assert.deepEqual(fresh.hiddenFields, [ 'email' ]);
  const entries = await auditFor(apos, sam._id);
  assert.ok(entries.some(entry => entry.action === 'update' && entry.by && entry.by.title === 'Sample, Sam'));
});

test('a member may not edit another household, or one with no adults', async () => {
  const pat = find('Pat', 'Placeholder');
  const sampleHousehold = directory.householdIdOf(find('Sam', 'Sample'));
  assert.equal(await mod.editContext(memberViewer(pat), sampleHousehold), null);
  assert.ok(await mod.editContext(officeViewer, sampleHousehold));
});

test('an email another person already has is refused before anything is saved', async () => {
  const sam = find('Sam', 'Sample');
  const householdId = directory.householdIdOf(sam);
  await assert.rejects(
    save(memberViewer(sam), {
      _id: 'u1',
      title: 'Sample, Sam'
    }, householdId,
    context => post(context, {
      street: '2 Other Street',
      [`p.${sam._id}.email`]: 'pat.placeholder@example.com'
    })),
    error => error.code === 'EMAIL_TAKEN'
  );
  const fresh = (await mod.snapshot()).households.find(household => household._id === householdId);
  assert.notEqual(fresh.address.street, '2 Other Street');
});

test('the office can rename the household, set status and mark someone inactive', async () => {
  const pam = find('Pam', 'Placeholder');
  const householdId = directory.householdIdOf(pam);
  await save(officeViewer, {
    _id: 'office',
    title: 'Demo, Casey'
  }, householdId,
  context => post(context, {
    title: 'Placeholder family',
    autoName: undefined,
    [`p.${pam._id}.status`]: 'regular',
    [`p.${pam._id}.inactiveReason`]: 'left'
  }));
  const next = await mod.snapshot();
  assert.equal(next.households.find(household => household._id === householdId).title, 'Placeholder family');
  const fresh = next.people.find(person => person._id === pam._id);
  assert.equal(fresh.status, 'regular');
  assert.equal(fresh.inactiveReason, 'left');
  assert.equal(rules.isInactive(fresh), true);
  const history = await mod.history({ id: householdId }, 'en');
  assert.ok(history.some(row => row.by === 'Demo, Casey' && row.changes.some(change => change.field === 'title')));
});

// LGC-122: the Groups checklist on the office's edit form.
const office = {
  _id: 'office',
  title: 'Demo, Casey'
};
// The office form also carries the household name and its generator box.
const officePost = (ctx, extra = {}) => post(ctx, {
  title: ctx.household.title,
  autoName: ctx.household.autoName === false ? undefined : 'on',
  ...extra
});

test('the office ticks and unticks groups; the group stays the one record, and the history shows it', async () => {
  const lyle = find('Pam', 'Placeholder');
  const householdId = directory.householdIdOf(lyle);
  const context = await mod.editContext(officeViewer, householdId);
  const fellowship = context.groups.find(group => group.groupType !== 'serving' && !(group.membersIds || []).includes(lyle._id));
  const serving = context.groups.find(group => group.groupType === 'serving' && !(group.membersIds || []).includes(lyle._id));
  assert.ok(fellowship && serving, 'the demo has both kinds, with room for her');
  const key = group => `p.${lyle._id}.group.${group._id}`;
  const marker = `p.${lyle._id}.groupsShown`;
  const has = async group => ((await mod.snapshot()).groups.find(item => item._id === group._id).membersIds || []).includes(lyle._id);

  // The checklist lists them apart, ticked where the person is a member.
  const model = mod.formModel(context, null, [], key => key);
  const boxes = model.people.find(person => person.id === lyle._id).groups;
  assert.ok(boxes.serving.some(box => box.groupId === serving._id && !box.member));
  assert.ok(boxes.fellowship.some(box => box.groupId === fellowship._id && !box.member));

  await save(officeViewer, office, householdId, ctx => officePost(ctx, {
    [marker]: '1',
    [key(fellowship)]: 'on',
    [key(serving)]: 'on'
  }));
  assert.equal(await has(fellowship), true);
  assert.equal(await has(serving), true);
  const view = directory.householdView({
    viewer: officeViewer,
    household: (await mod.snapshot()).households.find(item => item._id === householdId),
    snapshot: await mod.snapshot()
  });
  const onPage = view.people.find(person => person.id === lyle._id).groups;
  assert.ok(onPage.includes(fellowship.title) && onPage.includes(serving.title));

  const history = await mod.history({ id: householdId }, 'en');
  const row = history.find(item => item.changes.some(change => change.field === 'groups'));
  assert.ok(row, 'the change is in the household history');
  assert.equal(row.by, 'Demo, Casey');
  assert.match(row.changes.find(change => change.field === 'groups').new, new RegExp(serving.title));

  // Saving the same ticks again changes nothing and adds no entry.
  const entries = (await auditFor(apos, lyle._id)).length;
  await save(officeViewer, office, householdId, ctx => officePost(ctx, {
    [marker]: '1',
    [key(fellowship)]: 'on',
    [key(serving)]: 'on'
  }));
  assert.equal((await auditFor(apos, lyle._id)).length, entries);

  // Unticking removes them, and other members of the group stay.
  const others = ((await mod.snapshot()).groups.find(item => item._id === serving._id).membersIds || []).filter(id => id !== lyle._id);
  await save(officeViewer, office, householdId, ctx => officePost(ctx, {
    [marker]: '1',
    [key(fellowship)]: 'on'
  }));
  assert.equal(await has(serving), false);
  assert.equal(await has(fellowship), true);
  const after = (await mod.snapshot()).groups.find(item => item._id === serving._id).membersIds || [];
  assert.deepEqual(after.sort(), others.sort());
});

test('a form without the checklist leaves groups alone, and a member can neither see nor post it', async () => {
  const sam = find('Sam', 'Sample');
  const householdId = directory.householdIdOf(sam);
  const context = await mod.editContext(officeViewer, householdId);
  const group = context.groups[0];
  const members = () => mod.snapshot().then(snap => snap.groups.find(item => item._id === group._id).membersIds || []);
  const before = await members();

  // The office posting no marker: nothing changes.
  await save(officeViewer, office, householdId, ctx => officePost(ctx));
  assert.deepEqual(await members(), before);

  // A member's context has no groups and their form model has no checklist.
  const memberContext = await mod.editContext(memberViewer(sam), householdId);
  assert.deepEqual(memberContext.groups, []);
  const model = mod.formModel(memberContext, null, [], key => key);
  assert.ok(model.people.every(person => !person.groups));

  // A forged post from a member is ignored.
  await save(memberViewer(sam), {
    _id: 'u1',
    title: 'Sample, Sam'
  }, householdId, ctx => post(ctx, {
    [`p.${sam._id}.groupsShown`]: '1',
    [`p.${sam._id}.group.${group._id}`]: before.includes(sam._id) ? undefined : 'on'
  }));
  assert.deepEqual(await members(), before);
});

// Saves the Groups checklist for some people straight through applyGroups,
// with the given groups on the form.
function saveGroups(groups, people) {
  const system = apos.task.getReq();
  return mod.applyGroups(system, { groups }, { people });
}
async function newGroup(title) {
  return apos.group.insert(apos.task.getReq(), {
    ...apos.group.newInstance(),
    title,
    groupType: 'fellowship'
  });
}
const groupEntries = async personId => (await auditFor(apos, personId))
  .filter(entry => entry.changes.some(change => change.field === 'groups'));

test('two office saves adding different people to one group at once both land', async () => {
  const group = await newGroup('Race Test Group');
  const sam = find('Sam', 'Sample');
  const pam = find('Pam', 'Placeholder');
  await Promise.all([
    saveGroups([ group ], [ {
      id: sam._id,
      groups: [ group._id ]
    } ]),
    saveGroups([ group ], [ {
      id: pam._id,
      groups: [ group._id ]
    } ])
  ]);
  const saved = await apos.doc.db.findOne({ _id: group._id });
  assert.deepEqual([ ...saved.membersIds ].sort(), [ sam._id, pam._id ].sort());
});

test('when a later group fails to save, the ones already saved are in the person\'s history', async () => {
  const first = await newGroup('Partial First');
  const second = await newGroup('Partial Second');
  const sam = find('Sam', 'Sample');
  const update = apos.group.update;
  apos.group.update = async (req, doc, ...rest) => {
    if (doc._id === second._id) {
      throw new Error('forced failure');
    }
    return update.call(apos.group, req, doc, ...rest);
  };
  try {
    await assert.rejects(saveGroups([ first, second ], [ {
      id: sam._id,
      groups: [ first._id, second._id ]
    } ]), /forced failure/);
  } finally {
    apos.group.update = update;
  }
  assert.ok((await apos.doc.db.findOne({ _id: first._id })).membersIds.includes(sam._id));
  const entry = (await groupEntries(sam._id)).at(-1);
  assert.ok(entry, 'the person has a groups entry');
  const groups = entry.changes.find(change => change.field === 'groups');
  assert.match(groups.new, /Partial First/);
  assert.doesNotMatch(groups.new, /Partial Second/);
});

test('moving someone between two groups with the same title is in their history', async () => {
  const from = await newGroup('Same Title Team');
  const to = await newGroup('Same Title Team');
  const pam = find('Pam', 'Placeholder');
  await saveGroups([ from, to ], [ {
    id: pam._id,
    groups: [ from._id ]
  } ]);
  const entries = (await groupEntries(pam._id)).length;
  await saveGroups([ from, to ], [ {
    id: pam._id,
    groups: [ to._id ]
  } ]);
  const isIn = async group => (await apos.doc.db.findOne({ _id: group._id }))
    .membersIds.includes(pam._id);
  assert.equal(await isIn(from), false);
  assert.equal(await isIn(to), true);
  assert.equal((await groupEntries(pam._id)).length, entries + 1);
});

test('the demo seed is idempotent and resets only on request', async () => {
  const count = (await mod.snapshot()).people.length;
  assert.equal((await mod.seedDemo()).seeded, false);
  assert.equal((await mod.snapshot()).people.length, count);
  const again = await mod.seedDemo({ reset: true });
  assert.equal(again.seeded, true);
  assert.equal((await mod.snapshot()).people.length, count);
});

// LGC-85: the first-sign-in privacy screen.
test('a member is sent to the privacy screen once; saving records it and their choices', async () => {
  const dir = apos.modules['church-directory'];
  const household = await apos.household.insert(apos.task.getReq(), {
    ...apos.household.newInstance(),
    title: 'Privacytest',
    address: { street: '1 Quiet Ln', city: 'La Grange', state: 'TX', zip: '78945' }
  });
  const person = await apos.person.insert(apos.task.getReq(), {
    ...apos.person.newInstance(),
    firstName: 'Priv',
    lastName: 'Privacytest',
    dateOfBirth: '1970-01-01',
    email: 'priv.test@example.com',
    cellphone: '(979) 555-0199',
    hiddenFields: [ 'birthday' ],
    householdIds: [ household._id ]
  });
  const viewer = await dir.viewerFor({ role: 'guest', personId: person._id });
  assert.equal(viewer.privacyPending, true, 'not seen yet');
  const office = await dir.viewerFor({ role: 'admin', personId: person._id, title: 'Office' });
  assert.ok(!office.privacyPending, 'the office is exempt');

  assert.equal(dir.privacyNext('/members/household/x'), '/members/household/x');
  assert.equal(dir.privacyNext('https://evil.example/'), '/members/directory');
  assert.equal(dir.privacyNext('//evil.example/members/'), '/members/directory');
  assert.equal(dir.privacyNext('/members/privacy?next=/members/directory'), '/members/directory');
});
