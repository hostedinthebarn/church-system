// The bulletin prefill tool (LGC-160), against a real database. Made-up text
// and people only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, destroy, makeHousehold, makePerson } = require('./helpers.js');
const { prefillWeek, registerPrefillTool } = require('../modules/bulletin/lib/prefill.js');

let apos;
let req;
const LAST = '2026-12-06';
const THIS = '2026-12-13';
const NEXT = '2026-12-20';

test.before(async () => {
  apos = await start();
  req = apos.task.getReq();
});
test.after(async () => {
  await destroy(apos);
});

const bulletin = () => apos.bulletin;
const draftedOf = doc => bulletin().draftedList(doc);

test('with no earlier bulletin it makes an empty draft and reports what a person must write', async () => {
  const report = await prefillWeek(bulletin(), req, LAST);
  assert.equal(report.created, true);
  assert.equal(report.status, 'draft');
  assert.equal(report.announcements.action, 'nothing');
  assert.deepEqual(report.forAPersonToWrite, [ 'Prayer List', 'Welcome!', 'Announcements', 'Last Sunday' ]);
  assert.equal(report.readyToSignOff, false);
  const doc = await bulletin().findWeek(req, LAST);
  for (const key of [ 'prayerRequests', 'continuePraying', 'shutIns', 'military', 'devotional', 'announcements', 'figures' ]) {
    assert.ok(!doc[key], `${key} must stay empty`);
  }
  assert.deepEqual(draftedOf(doc), []);
});

test('it carries last week\'s announcements that still apply, flagged, and leaves every other box empty', async () => {
  await bulletin().save(req, LAST, {
    hand: {
      announcements: 'Welcome our guests.\n\nSupper Dec 6 at the hall.\n\n- Choir 12/17\n- Work day Dec 12',
      devotional: 'Made-up devotional that stays where it is.'
    }
  });
  const report = await prefillWeek(bulletin(), req, THIS);
  assert.equal(report.created, true);
  assert.equal(report.announcements.action, 'filled');
  assert.deepEqual(report.announcements.carried, [ 'Welcome our guests.', '- Choir 12/17' ]);
  assert.equal(report.announcements.dropped.length, 2);
  const doc = await bulletin().findWeek(req, THIS);
  assert.equal(doc.announcements, 'Welcome our guests.\n\n- Choir 12/17');
  // Last week's devotional (the intro) is not carried or regenerated.
  assert.ok(!doc.devotional);
  assert.deepEqual(draftedOf(doc), [ { field: 'announcements', carried: [ 'Welcome our guests.', '- Choir 12/17' ] } ]);
  assert.equal(doc.status, 'draft');
  assert.ok(report.forAPersonToWrite.includes('Welcome!'));
  // The warning on the edit screen says so.
  const model = await bulletin().model(req, THIS, doc);
  assert.match(model.warnings.find(w => w.code === 'drafted').message, /Announcements \(2 items carried over/);
  // Last week's own bulletin is untouched.
  const last = await bulletin().findWeek(req, LAST);
  assert.match(last.announcements, /Supper Dec 6/);
  assert.deepEqual(draftedOf(last), []);
});

test('running it again changes nothing, and it never touches a box a person typed in', async () => {
  const before = await bulletin().findWeek(req, THIS);
  const again = await prefillWeek(bulletin(), req, THIS);
  assert.equal(again.announcements.action, 'kept');
  assert.equal(again.created, false);
  const after = await bulletin().findWeek(req, THIS);
  assert.equal(after.announcements, before.announcements);
  assert.equal(after.updatedAt.getTime(), before.updatedAt.getTime());

  // A week that already has text keeps it byte for byte.
  await bulletin().save(req, NEXT, { hand: { announcements: 'Typed by Brynna.\n', devotional: 'Her intro.' } });
  const kept = await prefillWeek(bulletin(), req, NEXT);
  assert.equal(kept.announcements.action, 'kept');
  const doc = await bulletin().findWeek(req, NEXT);
  assert.equal(doc.announcements, 'Typed by Brynna.\n');
  assert.equal(doc.devotional, 'Her intro.');
  assert.deepEqual(draftedOf(doc), []);
});

test('editing a drafted box clears its flag; saving it unchanged keeps the flag', async () => {
  const doc = await bulletin().findWeek(req, THIS);
  await bulletin().save(req, THIS, { hand: { announcements: doc.announcements, devotional: 'Her intro.' } });
  assert.equal(draftedOf(await bulletin().findWeek(req, THIS)).length, 1);
  await bulletin().save(req, THIS, { hand: { announcements: `${doc.announcements}\n\nAdded by a person.` } });
  const edited = await bulletin().findWeek(req, THIS);
  assert.deepEqual(draftedOf(edited), []);
  const model = await bulletin().model(req, THIS, edited);
  assert.ok(!model.warnings.some(w => w.code === 'drafted'));
  // The live preview applies the same rule to a copy, and stores nothing.
  await prefillWeek(bulletin(), req, '2026-12-27');
  const fresh = await bulletin().findWeek(req, '2026-12-27');
  assert.equal(draftedOf(fresh).length, 1);
  const copy = bulletin().applyDraft({ ...fresh }, { hand: { announcements: 'Something else' } });
  assert.deepEqual(copy.drafted, []);
  assert.equal(draftedOf(await bulletin().findWeek(req, '2026-12-27')).length, 1);
});

test('a signed-off week is refused, and so is a day that is not a Sunday', async () => {
  const week = '2027-01-10';
  await bulletin().save(req, week, { hand: { prayerRequests: 'a', devotional: 'b', announcements: 'c', figures: 'd' } });
  await bulletin().setStatus(req, week, { status: 'signedOff', overflow: [ { panel: 'left', lines: 0 } ] });
  await assert.rejects(() => prefillWeek(bulletin(), req, week), /already signed off or printed/);
  assert.equal((await bulletin().findWeek(req, week)).status, 'signedOff');
  await assert.rejects(() => prefillWeek(bulletin(), req, '2027-01-11'), /Sunday/);
  await assert.rejects(() => prefillWeek(bulletin(), req, 'soon'), /YYYY-MM-DD/);
});

test('the report names no member: roster and birthdays are counts, and birthdays are off unless the church switches them on', async () => {
  const household = await makeHousehold(apos, req);
  await makePerson(apos, req, household, { firstName: 'Zelda', lastName: 'Adult', dateOfBirth: '1980-01-19' });
  await makePerson(apos, req, household, { firstName: 'Quincy', lastName: 'Minor', dateOfBirth: '2015-01-19' });
  await makePerson(apos, req, household, {
    firstName: 'Wilbur', lastName: 'Hidden', dateOfBirth: '1970-01-20', hiddenFields: [ 'birthday' ]
  });
  const off = await prefillWeek(bulletin(), req, '2027-01-17');
  assert.deepEqual(off.birthdays, { on: false });
  const site = apos.modules['church-site'].options.site;
  const before = site.bulletin.switches;
  site.bulletin.switches = { birthdays: { print: true } };
  try {
    const on = await prefillWeek(bulletin(), req, '2027-01-17');
    assert.deepEqual(on.birthdays, { on: true, listed: 1 });
    const text = JSON.stringify(on);
    for (const leak of [ 'Zelda', 'Quincy', 'Wilbur', '1980', '2015' ]) {
      assert.ok(!text.includes(leak), `${leak} leaked`);
    }
  } finally {
    site.bulletin.switches = before;
  }
  assert.ok(Array.isArray(off.serving.sundays) && off.serving.sundays.length === 2);
  assert.ok(Array.isArray(off.events.inBulletin));
  assert.ok(off.setOnce.some(item => item.id === 'contact' && item.filled));
  assert.ok(off.setOnce.some(item => item.id === 'leadership' && !item.filled));
});

test('the MCP tool: registered as bulletin_prefill_week, office only, audited, and it cannot sign off', async () => {
  const tools = new Map();
  const audits = [];
  const mcp = {
    addTool: tool => tools.set(tool.name, tool),
    actingReq: user => apos.task.getReq({ user, mode: 'draft' })
  };
  registerPrefillTool(mcp, bulletin());
  const tool = tools.get('bulletin_prefill_week');
  assert.equal(tool.readOnly, false);
  assert.deepEqual(Object.keys(tool.inputSchema), [ 'weekOf' ]);
  assert.ok(!/sign(ed)? off/i.test(Object.keys(tool.inputSchema).join()));
  const ctx = user => ({ user, audit: extra => audits.push(extra) });

  // A member who is not office admin is refused.
  await assert.rejects(
    () => tool.handler(null, { weekOf: THIS }, ctx({ role: 'guest', _id: 'guest' })),
    /Only the office/
  );
  const result = await tool.handler(null, { weekOf: '2027-02-07' }, ctx({ role: 'admin', _id: 'admin-user' }));
  assert.equal(result.weekOf, '2027-02-07');
  assert.equal(result.status, 'draft');
  assert.deepEqual(audits.at(-1), {
    docType: 'bulletin', weekOf: '2027-02-07', created: true, changed: [ 'announcements' ]
  });
  // With no date it means the coming Sunday, in the church's time zone.
  const dflt = await tool.handler(null, {}, ctx({ role: 'admin', _id: 'admin-user' }));
  assert.equal(dflt.weekOf, require('../lib/rules.js').bulletinSunday());
  // A refusal from the site reads as a refusal.
  await assert.rejects(() => tool.handler(null, { weekOf: '2027-02-08' }, ctx({ role: 'admin', _id: 'admin-user' })), /Sunday/);
});

test('without the MCP the site still starts, and with it the tool is added', async () => {
  // The test app has no MCP module: nothing was registered and nothing broke.
  assert.equal(apos.modules['@hostedinthebarn/apostrophe-mcp'], undefined);
});

// Claude's own requests carry `aposAi`, as the MCP's actingReq does.
const claudeReq = () => apos.task.getReq({ aposAi: true });

test('everything Claude writes is flagged, a Claude edit never clears a flag, and sign-off stops on flagged text until a person edits or confirms it', async () => {
  const week = '2027-03-07';
  const ai = claudeReq();
  const typed = { prayerRequests: 'Made-up prayer line', devotional: 'Made-up words', announcements: 'Made-up news', figures: 'Made-up figures' };
  // Like bulletin_update_draft: a new week written through the manager.
  await bulletin().insert(ai, {
    ...bulletin().newInstance(), title: `Bulletin ${week}`, weekOf: week, status: 'draft', ...typed
  });
  let doc = await bulletin().findWeek(req, week);
  assert.deepEqual(draftedOf(doc).map(item => item.field).sort(), [ 'announcements', 'devotional', 'figures', 'prayerRequests' ]);
  // Claude rewriting a flagged box keeps the flag; rewriting to the same text changes nothing.
  await bulletin().update(ai, { ...doc, announcements: 'Made-up news, reworded' });
  doc = await bulletin().findWeek(req, week);
  assert.equal(draftedOf(doc).length, 4);
  assert.deepEqual(draftedOf(doc).find(item => item.field === 'announcements').carried, []);
  // Claude emptying a box leaves nothing to read.
  await bulletin().update(ai, { ...doc, shutIns: 'x' });
  await bulletin().update(ai, { ...(await bulletin().findWeek(req, week)), shutIns: '' });
  assert.ok(!draftedOf(await bulletin().findWeek(req, week)).some(item => item.field === 'shutIns'));
  // Sign-off names the flagged sections.
  const measured = { overflow: [ { panel: 'left', lines: 0 } ] };
  await assert.rejects(
    () => bulletin().setStatus(req, week, { status: 'signedOff', ...measured }),
    /Claude wrote text in: Prayer List, Welcome!, Announcements, Last Sunday/
  );
  // A person edits one box and confirms the others.
  await bulletin().save(req, week, { hand: { devotional: 'Her own words' } });
  await assert.rejects(() => bulletin().confirmDrafted(ai, week, 'prayerRequests'), /Only a person/);
  // Her edit already cleared that flag, so confirming it too changes nothing.
  assert.equal((await bulletin().confirmDrafted(req, week, 'devotional')).devotional, 'Her own words');
  await bulletin().confirmDrafted(req, week, 'prayerRequests');
  await bulletin().confirmDrafted(req, week, 'announcements');
  await assert.rejects(
    () => bulletin().setStatus(req, week, { status: 'signedOff', ...measured }),
    /Claude wrote text in: Last Sunday/
  );
  await bulletin().confirmDrafted(req, week, 'figures');
  assert.equal((await bulletin().setStatus(req, week, { status: 'signedOff', ...measured })).status, 'signedOff');
  assert.equal((await bulletin().findWeek(req, week)).announcements, 'Made-up news, reworded');
});

test('the prefill tool reports the items it dropped, and a person\'s confirm leaves the text exactly as it was', async () => {
  const last = '2027-04-04';
  const next = '2027-04-11';
  await bulletin().save(req, last, { hand: { announcements: 'Supper Apr 4\n\n- 1/2 cup of flour for the bake sale\n- 5/6 grade class meets in the hall' } });
  const report = await prefillWeek(bulletin(), req, next);
  assert.deepEqual(report.announcements.dropped, [ 'Supper Apr 4' ]);
  assert.equal(report.announcements.carried.length, 2);
  // With every box filled, the tool still says no until a person has read its text.
  await bulletin().save(req, next, { hand: { prayerRequests: 'a', devotional: 'b', figures: 'c' } });
  const unread = await prefillWeek(bulletin(), req, next);
  assert.deepEqual([ unread.forAPersonToWrite, unread.forAPersonToRead, unread.readyToSignOff ], [ [], [ 'Announcements' ], false ]);
  const before = (await bulletin().findWeek(req, next)).announcements;
  await bulletin().confirmDrafted(req, next, 'announcements');
  const after = await bulletin().findWeek(req, next);
  assert.equal(after.announcements, before);
  assert.deepEqual(draftedOf(after), []);
  assert.equal((await prefillWeek(bulletin(), req, next)).readyToSignOff, true);
});
