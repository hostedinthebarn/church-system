// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
// LGC-175: the Lord's Supper prayer rule, per-Sunday cover with fill-ins, serve-together
// sets, and overrides on publish and swap.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, makeHousehold, makePerson
} = require('./helpers.js');
const { createFakeSender, createMailer } = require('../lib/mail.js');

let apos;
let req;
let sender;
const people = {};

const NAMES = [ 'Aspen', 'Briar', 'Clover', 'Dune', 'Ember', 'Fern', 'Gorse' ];
// Aspen and Briar do not lead prayer; the rest do. Gorse is not in the group.
const LEADS = [ 'Clover', 'Dune', 'Ember', 'Fern' ];
const slot = (role, date, number) => `s_${role}_${date || 'month'}_${number}`;

async function groupMembers(title, members, leaders = []) {
  const group = await apos.doc.db.findOne({
    type: 'group',
    title
  });
  await apos.doc.db.updateOne({ _id: group._id }, {
    $set: {
      membersIds: members.map(item => item._id),
      membersFields: Object.fromEntries(members.map(item => [ item._id, { leadsPrayer: leaders.includes(item.firstName) } ]))
    }
  });
}

async function away(name, date) {
  await apos.awayDate.insert(req, {
    ...apos.awayDate.newInstance(),
    personIds: [ people[name]._id ],
    startDate: date,
    endDate: date
  });
}

async function suggested(month) {
  const state = await apos.roster.view(req, month);
  return state.assignments;
}

const communion = assignments => assignments.filter(entry => entry.role === 'communion').map(entry => entry.person);
const form = assignments => Object.fromEntries(assignments.map(entry => [ slot(entry.role, entry.date, entry.slot), entry.person || '' ]));
const parsed = async (month, body) => {
  const { roles } = await apos.roster.rolesAndNames();
  return apos.roster.parseForm(body, month, roles);
};
const types = warnings => warnings.map(warning => warning.type);

test.before(async () => {
  sender = createFakeSender();
  apos = await start({
    'church-signin': {
      options: {
        mail: createMailer({
          sender,
          allowlist: [ '@example.com' ]
        })
      }
    }
  });
  req = apos.task.getReq();
  await apos.servingRole.ensureDefaults(req);
  for (const name of NAMES) {
    const household = await makeHousehold(apos, req);
    people[name] = await makePerson(apos, req, household, {
      firstName: name,
      lastName: 'Table',
      email: `${name.toLowerCase()}@example.com`
    });
  }
  const group = NAMES.slice(0, 6).map(name => people[name]);
  await groupMembers('Lord\'s Supper', group, LEADS);
  // The settings are the office's to set on the role; here, as the demo has them.
  await apos.doc.db.updateOne({
    type: 'serving-role',
    roleKey: 'communion'
  }, {
    $set: {
      prayersPerSunday: 3,
      maxNonPrayerLeaders: 1
    }
  });
});
test.after(async () => {
  await destroy(apos);
});

test('the role carries the two settings and the group the leader mark', async () => {
  const { roles } = await apos.roster.rolesAndNames();
  const supper = roles.find(role => role.id === 'communion');
  assert.equal(supper.prayersPerSunday, 3);
  assert.equal(supper.maxNonLeaders, 1);
  assert.deepEqual(supper.leaders.sort(), LEADS.map(name => people[name]._id).sort());
  // A role without the settings has none of them.
  const trays = roles.find(role => role.id === 'trays');
  assert.equal(trays.prayersPerSunday, null);
  assert.equal(trays.maxNonLeaders, null);
});

test('the rotation never suggests more than one man who does not lead prayer', async () => {
  const picked = communion(await suggested('2027-02'));
  assert.equal(picked.length, 4);
  const others = picked.filter(id => ![ ...LEADS ].map(name => people[name]._id).includes(id));
  assert.equal(others.length, 1);
  // Aspen is first by order; Briar is passed over for the next man who leads prayer.
  assert.deepEqual(picked, [ 'Aspen', 'Clover', 'Dune', 'Ember' ].map(name => people[name]._id));
  const state = await apos.roster.view(req, '2027-02');
  assert.deepEqual(types(state.warnings).filter(type => type !== 'empty'), []);
});

test('an away date that leaves too few prayer-leaders warns for that date, and a fill-in clears it', async () => {
  const month = '2027-02';
  await away('Dune', '2027-02-14');
  let state = await apos.roster.view(req, month);
  const short = state.warnings.filter(warning => warning.type === 'prayer-short');
  assert.deepEqual(short.map(warning => warning.date), [ '2027-02-14' ]);

  const choices = await apos.roster.fillInChoices(req, month, 'communion', '2027-02-14');
  assert.deepEqual(choices.map(choice => choice.id), [ people.Fern._id ], 'Gorse is not in the group; Briar does not lead prayer');
  await assert.rejects(apos.roster.addFillIn(req, month, {
    role: 'communion',
    date: '2027-02-14',
    person: people.Briar._id
  }), /prayer-leader/);

  const before = sender.outbox().length;
  await apos.roster.addFillIn(req, month, {
    role: 'communion',
    date: '2027-02-14',
    person: people.Fern._id
  });
  assert.equal(sender.outbox().length, before, 'an unpublished month sends nothing yet');
  state = await apos.roster.view(req, month);
  assert.deepEqual(types(state.warnings).filter(type => type === 'prayer-short'), []);
  assert.equal(state.fillIns.length, 1);
  assert.equal(state.doc.status, 'draft');
});

test('publishing is refused while the prayer rule fails, and works with an override and a reason', async () => {
  const month = '2027-03';
  await away('Dune', '2027-03-14');
  const assignments = await parsed(month, form(await suggested(month)));
  const refusal = await apos.roster.publish(req, month, assignments).then(() => null, error => error);
  assert.ok(refusal, 'refused');
  assert.equal(refusal.code, 'prayer-rule');
  assert.match(refusal.message, /prayer/i);
  assert.deepEqual(types(refusal.problems), [ 'prayer-short' ]);
  assert.ok(!(await apos.roster.findMonth(req, month)), 'nothing was saved or published');
  assert.equal(sender.outbox().filter(message => /2027-03/.test(message.subject)).length, 0);

  // An override needs a reason.
  for (const reason of [ undefined, '', '   ' ]) {
    const again = await apos.roster.publish(req, month, assignments, { override: { reason } }).then(() => null, error => error);
    assert.equal(again.code, 'prayer-rule');
    assert.equal(again.reasonMissing, true);
  }
  assert.ok(!(await apos.roster.findMonth(req, month)));

  const result = await apos.roster.publish(req, month, assignments, { override: { reason: 'Dune will be back in time to serve' } });
  assert.ok(result.sent > 0);
  const doc = await apos.roster.findMonth(req, month);
  assert.equal(doc.status, 'published');
  const entries = await apos.churchAudit.collection.find({
    recordType: 'roster',
    recordId: doc._id,
    action: 'override'
  }).toArray();
  assert.equal(entries.length, 1);
  assert.match(entries[0].changes[0].new, /Publish anyway/);
  assert.match(entries[0].changes[0].new, /Dune will be back in time to serve/);
  assert.match(entries[0].changes[0].new, /2027-03-14/);
  assert.ok(entries[0].by && entries[0].at);
});

test('a swap is refused while the rule fails, and works with an override; a fill-in fixes it', async () => {
  const month = '2027-03';
  const doc = await apos.roster.findMonth(req, month);
  const body = form(doc.assignments);
  const key = slot('communion', null, 4);
  // Ember out, Fern in: two prayer-leaders still on the 14th.
  body[key] = people.Fern._id;
  const next = await parsed(month, body);
  const refusal = await apos.roster.swap(req, month, next).then(() => null, error => error);
  assert.equal(refusal.code, 'prayer-rule');
  assert.equal((await apos.roster.findMonth(req, month)).assignments.find(entry => entry.slot === 4).person, people.Ember._id);

  const before = sender.outbox().length;
  const done = await apos.roster.swap(req, month, next, { override: { reason: 'Ember is ill; Dune is back on the 14th' } });
  assert.equal(done.sent, 2, 'only the two men the swap touches');
  assert.deepEqual(sender.outbox().slice(before).map(message => message.to).sort(),
    [ people.Ember.email, people.Fern.email ].sort());
  const entries = await apos.churchAudit.collection.find({
    recordType: 'roster',
    recordId: doc._id,
    action: 'override'
  }).toArray();
  assert.equal(entries.length, 2);
  assert.ok(entries.some(entry => /Swap anyway/.test(entry.changes[0].new)), 'the swap override is recorded');

  // A fill-in for the 14th on the published month emails the fill-in and the man he covers, nobody else.
  const mark = sender.outbox().length;
  const choices = await apos.roster.fillInChoices(req, month, 'communion', '2027-03-14');
  assert.deepEqual(choices.map(choice => choice.id), [ people.Ember._id ]);
  const added = await apos.roster.addFillIn(req, month, {
    role: 'communion',
    date: '2027-03-14',
    person: people.Ember._id
  });
  assert.equal(added.sent, 2);
  assert.deepEqual(sender.outbox().slice(mark).map(message => message.to).sort(),
    [ people.Dune.email, people.Ember.email ].sort());
  assert.match(sender.outbox().slice(mark).find(message => message.to === people.Ember.email).subject, /fill/i);

  // Now the rule holds: a swap needs no override.
  const fixed = form((await apos.roster.findMonth(req, month)).assignments);
  fixed[slot('communion', null, 1)] = people.Briar._id;
  const swapped = await apos.roster.swap(req, month, await parsed(month, fixed));
  assert.equal(swapped.sent, 2);
});

test('a swap that puts a second man who does not lead prayer in is refused, and changes nothing', async () => {
  const month = '2027-03';
  const doc = await apos.roster.findMonth(req, month);
  const body = form(doc.assignments);
  body[slot('communion', null, 2)] = people.Aspen._id; // Briar holds slot 1 now; Clover out
  const refusal = await apos.roster.swap(req, month, await parsed(month, body)).then(() => null, error => error);
  assert.equal(refusal.code, 'prayer-rule');
  assert.ok(types(refusal.problems).includes('non-leaders'));
  const after = await apos.roster.findMonth(req, month);
  assert.deepEqual(after.assignments, doc.assignments);
});

test('removing a fill-in puts the warning back and tells only the fill-in', async () => {
  const month = '2027-03';
  const mark = sender.outbox().length;
  await apos.roster.removeFillIn(req, month, {
    role: 'communion',
    date: '2027-03-14',
    person: people.Ember._id
  });
  assert.deepEqual(sender.outbox().slice(mark).map(message => message.to), [ people.Ember.email ]);
  const state = await apos.roster.view(req, month);
  assert.ok(types(state.warnings).includes('prayer-short'));
});

test('serve-together sets are kept when possible and flagged when not', async () => {
  const month = '2027-05';
  const make = (title, names, extra = {}) => apos.serveTogether.insert(req, {
    ...apos.serveTogether.newInstance(),
    title,
    peopleIds: names.map(name => people[name]._id),
    ...extra
  });
  // Fern comes in behind Clover.
  const kept = await make('Clover and Fern', [ 'Clover', 'Fern' ]);
  let state = await apos.roster.view(req, month);
  const picks = communion(state.assignments);
  assert.ok(picks.includes(people.Clover._id), 'Clover is on the table');
  assert.equal(picks.indexOf(people.Fern._id), picks.indexOf(people.Clover._id) + 1, 'Fern follows Clover');
  assert.deepEqual(types(state.warnings).filter(type => type === 'together'), []);

  // Ember and Fern: the four slots are used up before both fit, and the prayer rule comes first.
  await apos.serveTogether.delete(req, kept);
  await make('Aspen and Briar', [ 'Aspen', 'Briar' ]);
  state = await apos.roster.view(req, month);
  const together = state.warnings.filter(warning => warning.type === 'together');
  assert.equal(together.length, 1, 'Briar does not fit the allowance');
  assert.match(together[0].message, /Aspen/);
  assert.equal(apos.roster.blocking(state.warnings).length, 0, 'a set is a warning only');

  // The sets as the rotation takes them.
  const sets = await apos.roster.setsFor(req);
  assert.equal(sets.length, 1);
});

test('the email, the printed list and the bulletin never show the flag or the sets', async () => {
  const month = '2027-05';
  const state = await apos.roster.view(req, month);
  const layout = require('@church-system/roster-logic').layoutRoster({
    month,
    roles: state.roles,
    assignments: state.assignments,
    names: state.names
  });
  const mail = sender.outbox().map(message => `${message.subject}\n${message.text}`).join('\n');
  const everything = JSON.stringify(layout) + mail +
    JSON.stringify(await apos.roster.bulletinData(req, '2027-03-14')) +
    JSON.stringify(await apos.bulletin.model(req, '2027-03-14', null));
  for (const secret of [ 'leadsPrayer', 'leads prayer', 'Aspen and Briar', 'serve together', 'prayersPerSunday', 'maxNonLeaders', 'membersFields' ]) {
    assert.ok(!everything.toLowerCase().includes(secret.toLowerCase()), `"${secret}" appeared`);
  }
  // The coordinator's page does show them.
  const page = apos.roster.page(req, month, state);
  assert.ok(page.blocks.some(block => block.rows.some(row => row.slots.some(item => item.choices.some(choice => choice.leads === true)))));
  assert.ok(page.sets.length > 0);
});

test('a role without the settings rotates as it always did', async () => {
  await apos.doc.db.updateOne({
    type: 'serving-role',
    roleKey: 'communion'
  }, {
    $unset: {
      prayersPerSunday: '',
      maxNonPrayerLeaders: ''
    }
  });
  await apos.doc.db.deleteMany({ type: 'serve-together' });
  // The earlier months are history now, so this is the plain rotation: the
  // same as roster-logic gives for roles that carry no settings.
  const logic = require('@church-system/roster-logic');
  const { roles } = await apos.roster.rolesAndNames();
  const plain = logic.suggestRoster({
    month: '2027-06',
    roles: roles.map(role => ({
      ...role,
      leaders: [],
      prayersPerSunday: null,
      maxNonLeaders: null
    })),
    away: (await apos.roster.awayFor('2027-06')).sundays,
    history: await apos.roster.history('2027-06')
  });
  const picked = communion(await suggested('2027-06'));
  assert.deepEqual(picked, communion(plain.assignments));
  const state = await apos.roster.view(req, '2027-06');
  assert.deepEqual(types(state.warnings).filter(type => [ 'non-leaders', 'prayer-short', 'together' ].includes(type)), []);
});
