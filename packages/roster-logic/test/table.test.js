import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blockingProblems, checkRoster, checkTable, coveredBy, fillInCandidates, layoutRoster, layoutText, suggestRoster
} from '../src/index.js';

// LGC-175: the Lord's Supper prayer rule, per-Sunday cover with fill-ins, and
// "serve together" sets. Placeholder people only. December 2026 Sundays: 6, 13, 20, 27.
const DEC = ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27'];
const POOL = ['a', 'b', 'c', 'd', 'e', 'f'];
const names = { a: 'Alder', b: 'Birch', c: 'Cedar', d: 'Dogwood', e: 'Elm', f: 'Fir' };

const supper = (extra = {}) => ({
  id: 'communion', name: 'Lord\'s Supper', slots: 4, period: 'monthly', eligible: POOL,
  prayersPerSunday: 3, maxNonLeaders: 1, leaders: ['c', 'd', 'e', 'f'], ...extra
});
const who = (res, role, date = null) =>
  res.assignments.filter((a) => a.role === role && a.date === date).map((a) => a.person);
const month = (role, people) => people.map((person, i) => ({ role, date: null, slot: i + 1, person }));
const run = (roles, extra = {}) => suggestRoster({ month: '2026-12', roles, ...extra });

test('the rotation never suggests more than the allowed number of men who do not lead prayer', () => {
  // Alder and Birch come first by order and neither leads prayer: only Alder is taken.
  const res = run([supper()]);
  assert.deepEqual(who(res, 'communion'), ['a', 'c', 'd', 'e']);
  assert.deepEqual(res.warnings, []);
  const none = run([supper({ maxNonLeaders: 0 })]);
  assert.deepEqual(who(none, 'communion'), ['c', 'd', 'e', 'f']);
});

test('the limit holds whatever the history says', () => {
  const history = [
    { role: 'communion', person: 'c', date: '2026-11-29' },
    { role: 'communion', person: 'd', date: '2026-11-29' }
  ];
  const res = run([supper()], { history });
  const picked = who(res, 'communion');
  assert.ok(picked.filter((p) => !['c', 'd', 'e', 'f'].includes(p)).length <= 1);
  assert.deepEqual(picked, ['a', 'e', 'f', 'c']);
});

test('too few prayer-leaders: the slots stay empty rather than break the limit', () => {
  const res = run([supper({ leaders: ['c'], eligible: ['a', 'b', 'c'] })]);
  assert.deepEqual(who(res, 'communion'), ['a', 'c', null, null]);
  assert.equal(res.warnings.filter((w) => w.type === 'short-pool').length, 2);
});

test('a role without the new settings rotates exactly as before', () => {
  const plain = { id: 'communion', name: 'Lord\'s Supper', slots: 4, period: 'monthly', eligible: POOL };
  const before = run([plain]);
  assert.deepEqual(who(before, 'communion'), ['a', 'b', 'c', 'd']);
  // Leaders listed, sets given, but no settings: nothing changes.
  const same = run([{ ...plain, leaders: ['e', 'f'] }], { sets: [] });
  assert.deepEqual(same, before);
  // Only the prayers-per-Sunday setting: the rotation itself is untouched.
  assert.deepEqual(run([{ ...plain, prayersPerSunday: 3 }]), before);
});

test('a serve-together set is placed in the same period when it can be', () => {
  const plain = supper({ prayersPerSunday: undefined, maxNonLeaders: undefined });
  // Natural order is a, b, c, d; the set pulls Elm in behind Birch.
  const res = run([plain], { sets: [{ id: 's1', people: ['b', 'e'] }] });
  assert.deepEqual(who(res, 'communion'), ['a', 'b', 'e', 'c']);
  // A set that natural order already keeps together changes nothing.
  assert.deepEqual(who(run([plain], { sets: [{ id: 's2', people: ['a', 'b'] }] }), 'communion'), ['a', 'b', 'c', 'd']);
});

test('a set the rotation cannot keep together is left to the check, not forced', () => {
  const plain = supper({ prayersPerSunday: undefined, maxNonLeaders: undefined });
  const away = [
    { person: 'f', date: DEC[0] }, { person: 'f', date: DEC[1] }
  ];
  const res = run([plain], { sets: [{ id: 's', people: ['a', 'f'] }], away });
  assert.deepEqual(who(res, 'communion'), ['a', 'b', 'c', 'd']);
  const warnings = checkRoster({
    month: '2026-12', roles: [plain], assignments: res.assignments, away, names, sets: [{ id: 's', people: ['a', 'f'] }]
  });
  assert.deepEqual(warnings.filter((w) => w.type === 'together').map((w) => [w.role, w.date]), [['communion', null]]);
  assert.match(warnings.find((w) => w.type === 'together').message, /Alder and Fir/);
});

test('sets: too big, out of scope, a partner already busy, or too late in the slots are ignored', () => {
  const plain = supper({ prayersPerSunday: undefined, maxNonLeaders: undefined });
  const base = ['a', 'b', 'c', 'd'];
  // Bigger than the role's slots.
  assert.deepEqual(who(run([plain], { sets: [{ id: 'x', people: POOL }] }), 'communion'), base);
  // Scoped to another role.
  assert.deepEqual(who(run([plain], { sets: [{ id: 'x', people: ['a', 'f'], roles: ['trays'] }] }), 'communion'), base);
  // Scoped to this role (a two-person set is used).
  assert.deepEqual(who(run([plain], { sets: [{ id: 'x', people: ['a', 'f'], roles: ['communion'] }] }), 'communion'),
    ['a', 'f', 'b', 'c']);
  // A set of one is not a set.
  assert.deepEqual(who(run([plain], { sets: [{ id: 'x', people: ['a'] }] }), 'communion'), base);
  // Cedar's partners would not all fit in the slots left.
  assert.deepEqual(who(run([plain], { sets: [{ id: 'x', people: ['c', 'e', 'f'] }] }), 'communion'), base);
  // Fir already holds another monthly role: not pulled in as a partner.
  const other = { id: 'trays', name: 'Trays', slots: 1, period: 'monthly', eligible: ['f'] };
  const res = run([other, plain], { sets: [{ id: 'x', people: ['a', 'f'] }] });
  assert.deepEqual(who(res, 'communion'), base);
});

test('the prayer limit wins over a set, and a set can use the allowance when there is room', () => {
  // Alder takes the one place for a man who does not lead; Birch cannot be added to Cedar's set.
  const res = run([supper()], { sets: [{ id: 'x', people: ['c', 'b'] }] });
  assert.deepEqual(who(res, 'communion'), ['a', 'c', 'd', 'e']);
  // Dogwood leads and goes first by history; his partner Alder (no prayer) still fits the allowance.
  const history = ['a', 'b', 'c', 'e', 'f'].map((person) => ({ role: 'communion', person, date: '2026-11-29' }));
  const fits = run([supper()], { sets: [{ id: 'x', people: ['d', 'a'] }], history });
  assert.deepEqual(who(fits, 'communion'), ['d', 'a', 'c', 'e']);
});

test('a weekly role keeps a set together each Sunday', () => {
  const greeters = { id: 'greet', name: 'Greeters', slots: 2, period: 'weekly', eligible: POOL };
  const res = run([greeters], { sets: [{ id: 'x', people: ['a', 'd'] }] });
  assert.deepEqual(who(res, 'greet', DEC[0]), ['a', 'd']);
  const later = who(res, 'greet', DEC[1]);
  assert.ok(later.includes('a') === later.includes('d'));
});

test('checkTable: more men who do not lead prayer than allowed is a blocking problem', () => {
  const assignments = month('communion', ['a', 'b', 'c', 'd']);
  const found = checkTable({ month: '2026-12', roles: [supper({ prayersPerSunday: undefined })], assignments, names });
  const over = found.filter((w) => w.type === 'non-leaders');
  assert.equal(over.length, 1);
  assert.deepEqual([over[0].role, over[0].date, over[0].params.count, over[0].params.max], ['communion', null, 2, 1]);
  assert.match(over[0].message, /Alder, Birch/);
  assert.deepEqual(blockingProblems(found).map((w) => w.type), ['non-leaders']);
  // Weekly roles are counted a Sunday at a time.
  const weekly = supper({ id: 'greet', name: 'Greeters', period: 'weekly', slots: 2, prayersPerSunday: undefined });
  const rows = DEC.flatMap((date) => [{ role: 'greet', date, slot: 1, person: 'a' }, { role: 'greet', date, slot: 2, person: date === DEC[2] ? 'b' : 'c' }]);
  const flagged = checkTable({ month: '2026-12', roles: [weekly], assignments: rows, names });
  assert.deepEqual(flagged.filter((w) => w.type === 'non-leaders').map((w) => w.date), [DEC[2]]);
});

test('checkTable: an away date that leaves too few prayer-leaders warns for that date; a fill-in clears it', () => {
  const assignments = month('communion', ['a', 'c', 'd', 'e']);
  const role = supper();
  const clean = checkTable({ month: '2026-12', roles: [role], assignments, names });
  assert.deepEqual(clean, [], 'three leaders and one other: the first Sunday and every other is covered');

  const away = [{ person: 'd', date: DEC[1] }];
  const short = checkTable({ month: '2026-12', roles: [role], assignments, away, names });
  assert.deepEqual(short.map((w) => [w.type, w.date]), [['prayer-short', DEC[1]]]);
  assert.deepEqual([short[0].params.have, short[0].params.need], [2, 3]);
  assert.deepEqual(blockingProblems(short), short);

  const fillIns = [{ role: 'communion', date: DEC[1], person: 'f' }];
  assert.deepEqual(checkTable({ month: '2026-12', roles: [role], assignments, away, names, fillIns }), []);
  // The fill-in is for one Sunday only.
  const other = [{ person: 'd', date: DEC[1] }, { person: 'e', date: DEC[2] }];
  const still = checkTable({ month: '2026-12', roles: [role], assignments, away: other, names, fillIns });
  assert.deepEqual(still.map((w) => w.date), [DEC[2]]);
  // A fill-in who is away that day, or who does not lead prayer, does not count; nor twice the same man.
  const awayFill = [...away, { person: 'f', date: DEC[1] }];
  assert.equal(checkTable({ month: '2026-12', roles: [role], assignments, away: awayFill, names, fillIns }).length, 1);
  const weak = [{ role: 'communion', date: DEC[1], person: 'b' }];
  assert.equal(checkTable({ month: '2026-12', roles: [role], assignments, away, names, fillIns: weak }).length, 1);
  const twice = [...fillIns, { role: 'communion', date: DEC[1], person: 'f' }, { role: 'communion', date: DEC[1], person: 'c' }];
  assert.equal(checkTable({ month: '2026-12', roles: [role], assignments, away, names, fillIns: twice }).length, 0);
});

test('checkTable: an empty slot counts against the Sunday, and doubling up is never counted', () => {
  const role = supper();
  // Two leaders and two others is already over the limit; with three men down the Sunday is short too.
  const three = month('communion', ['a', 'c', 'd']);
  const found = checkTable({ month: '2026-12', roles: [role], assignments: three, names });
  assert.equal(found.filter((w) => w.type === 'prayer-short').length, 4);
  // The same man in two slots is one man, not two prayers.
  const doubled = [{ role: 'communion', date: null, slot: 1, person: 'c' }, { role: 'communion', date: null, slot: 2, person: 'c' },
    { role: 'communion', date: null, slot: 3, person: 'd' }, { role: 'communion', date: null, slot: 4, person: null }];
  assert.equal(checkTable({ month: '2026-12', roles: [role], assignments: doubled, names }).filter((w) => w.type === 'prayer-short').length, 4);
});

test('checkTable: a weekly role is covered a Sunday at a time', () => {
  const role = supper({ id: 'greet', name: 'Greeters', period: 'weekly', slots: 3, maxNonLeaders: undefined });
  const rows = DEC.flatMap((date) => ['c', 'd', 'e'].map((person, i) => ({ role: 'greet', date, slot: i + 1, person })));
  const away = [{ person: 'c', date: DEC[3] }];
  const found = checkTable({ month: '2026-12', roles: [role], assignments: rows, away, names });
  assert.deepEqual(found.map((w) => [w.type, w.date]), [['prayer-short', DEC[3]]]);
});

test('checkTable: sets are warnings, with their own type, and never blocking', () => {
  const plain = supper({ prayersPerSunday: undefined, maxNonLeaders: undefined });
  const sets = [{ id: 'p', people: ['a', 'b'] }, { id: 'q', people: ['c', 'f'], roles: ['communion'] }, { id: 'r', people: ['a', 'e'], roles: ['other'] }];
  const found = checkTable({ month: '2026-12', roles: [plain], assignments: month('communion', ['a', 'b', 'c', 'd']), sets, names });
  assert.deepEqual(found.map((w) => w.type), ['together']);
  assert.match(found[0].message, /Cedar and Fir/);
  assert.deepEqual(blockingProblems(found), []);
  // Neither of the pair serving is nothing to warn about.
  assert.deepEqual(checkTable({ month: '2026-12', roles: [plain], assignments: month('communion', ['a', 'b', 'd', 'e']), sets: [sets[1]], names }), []);
  // Weekly: warned for the Sunday it breaks.
  const greet = { id: 'greet', name: 'Greeters', slots: 2, period: 'weekly', eligible: POOL };
  const rows = DEC.flatMap((date) => [{ role: 'greet', date, slot: 1, person: 'a' }, { role: 'greet', date, slot: 2, person: date === DEC[1] ? 'c' : 'b' }]);
  const weekly = checkTable({ month: '2026-12', roles: [greet], assignments: rows, sets: [sets[0]], names });
  assert.deepEqual(weekly.map((w) => w.date), [DEC[1]]);
  // A set too large for the role is not applicable.
  assert.deepEqual(checkTable({ month: '2026-12', roles: [greet], assignments: rows, sets: [{ id: 'z', people: ['a', 'b', 'c'] }], names }), []);
});

test('a role without the new settings gets no new warnings, and checkRoster stays as it was', () => {
  const plain = { id: 'communion', name: 'Lord\'s Supper', slots: 4, period: 'monthly', eligible: POOL, leaders: ['c'] };
  const assignments = month('communion', ['a', 'b', 'c', 'd']);
  assert.deepEqual(checkTable({ month: '2026-12', roles: [plain], assignments, names }), []);
  assert.deepEqual(checkRoster({ month: '2026-12', roles: [plain], assignments, names }), []);
  // checkRoster brings the new warnings in when the settings exist.
  const found = checkRoster({ month: '2026-12', roles: [supper({ prayersPerSunday: undefined })], assignments, names, fillIns: [] });
  assert.deepEqual(found.map((w) => w.type), ['non-leaders']);
});

test('fillInCandidates: prayer-leaders free on that Sunday, in the group\'s order', () => {
  const role = supper();
  const assignments = month('communion', ['a', 'c', 'd', 'e']);
  assert.deepEqual(fillInCandidates({ month: '2026-12', role, date: DEC[1], roles: [role], assignments }), ['f']);
  // Away, already a fill-in, or serving another role that Sunday: not offered.
  const trays = { id: 'songs', name: 'Songs', slots: 1, period: 'weekly', eligible: ['f'] };
  const both = [...assignments, { role: 'songs', date: DEC[1], slot: 1, person: 'f' }];
  assert.deepEqual(fillInCandidates({ month: '2026-12', role, date: DEC[1], roles: [role, trays], assignments: both }), []);
  assert.deepEqual(fillInCandidates({ month: '2026-12', role, date: DEC[1], roles: [role], assignments, away: [{ person: 'f', date: DEC[1] }] }), []);
  assert.deepEqual(fillInCandidates({ month: '2026-12', role, date: DEC[1], roles: [role], assignments, fillIns: [{ role: 'communion', date: DEC[1], person: 'f' }] }), []);
  // Away on another Sunday is fine; a fill-in on another Sunday is fine.
  assert.deepEqual(fillInCandidates({
    month: '2026-12', role, date: DEC[1], roles: [role], assignments,
    away: [{ person: 'f', date: DEC[2] }], fillIns: [{ role: 'communion', date: DEC[2], person: 'f' }]
  }), ['f']);
  // A weekly role's holder that Sunday is excluded; another Sunday's is not.
  const weekly = supper({ id: 'songs', period: 'weekly', slots: 1, eligible: ['c', 'f'], leaders: ['c', 'f'] });
  const rows = [{ role: 'songs', date: DEC[0], slot: 1, person: 'c' }, { role: 'songs', date: DEC[1], slot: 1, person: 'f' }];
  assert.deepEqual(fillInCandidates({ month: '2026-12', role: weekly, date: DEC[0], roles: [weekly], assignments: rows }), ['f']);
});

test('coveredBy: the men down who lead prayer and are away that Sunday', () => {
  const role = supper();
  const assignments = month('communion', ['a', 'c', 'd', 'e']);
  const away = [{ person: 'a', date: DEC[1] }, { person: 'd', date: DEC[1] }, { person: 'e', date: DEC[2] }];
  assert.deepEqual(coveredBy({ role, date: DEC[1], assignments, away }), ['d']);
  assert.deepEqual(coveredBy({ role, date: DEC[0], assignments, away }), []);
  const weekly = supper({ id: 'songs', period: 'weekly' });
  const rows = [{ role: 'songs', date: DEC[1], slot: 1, person: 'c' }, { role: 'songs', date: DEC[2], slot: 1, person: 'd' }];
  assert.deepEqual(coveredBy({ role: weekly, date: DEC[1], assignments: rows, away: [{ person: 'c', date: DEC[1] }, { person: 'd', date: DEC[1] }] }), ['c']);
});

test('layout: a fill-in is named for its Sunday, and nothing about prayer or sets appears', () => {
  const role = supper();
  const assignments = month('communion', ['a', 'c', 'd', 'e']);
  const fillIns = [{ role: 'communion', date: DEC[1], person: 'f' }];
  const layout = layoutRoster({ month: '2026-12', roles: [role], assignments, names, fillIns });
  assert.deepEqual(layout.weekly[1].fillIns, [{ role: 'communion', name: 'Lord\'s Supper', person: 'Fir' }]);
  assert.equal(layout.weekly[0].fillIns, undefined);
  const text = layoutText(layout, { allMonth: 'All month', unfilled: '(unfilled)', fillIn: 'fill-in' });
  assert.match(text, /2026-12-13\nLord's Supper \(fill-in\): Fir/);
  const everything = JSON.stringify(layout) + text;
  for (const secret of ['leaders', 'prayer', 'maxNonLeaders', 'sets', 'together']) {
    assert.ok(!everything.includes(secret), secret);
  }
  // Without fill-ins the layout is what it was.
  assert.equal(layoutRoster({ month: '2026-12', roles: [role], assignments, names }).weekly[0].fillIns, undefined);
  // A fill-in for a person nobody named, and a role with no name given.
  const odd = layoutRoster({ month: '2026-12', roles: [role], assignments, fillIns: [{ role: 'x', date: DEC[0], person: 'z' }] });
  assert.deepEqual(odd.weekly[0].fillIns, [{ role: 'x', name: 'x', person: 'z' }]);
  assert.match(layoutText(odd), /\(fill-in\): z/);
});

test('a role with settings but nobody marked as a leader: nobody is a leader', () => {
  const bare = { id: 'communion', name: 'Lord\'s Supper', slots: 4, period: 'monthly', eligible: POOL, prayersPerSunday: 3, maxNonLeaders: 1 };
  assert.deepEqual(who(run([bare]), 'communion'), ['a', null, null, null]);
  const found = checkTable({ month: '2026-12', roles: [bare], assignments: month('communion', ['a', 'b', 'c', 'd']) });
  assert.match(found.find((w) => w.type === 'non-leaders').message, /a, b, c, d/);
  assert.equal(found.filter((w) => w.type === 'prayer-short').length, 4);
  assert.deepEqual(fillInCandidates({ month: '2026-12', role: bare, date: DEC[0], roles: [bare], assignments: [] }), []);
  assert.deepEqual(coveredBy({ role: bare, date: DEC[0], assignments: month('communion', ['a']) }), []);
});

test('a set of three: the partners follow in order and the allowance still counts', () => {
  const plain = supper({ prayersPerSunday: undefined, maxNonLeaders: undefined });
  assert.deepEqual(who(run([plain], { sets: [{ id: 'x', people: ['a', 'd', 'f'] }] }), 'communion'), ['a', 'd', 'f', 'b']);
  // With the allowance: Alder and Birch both don't lead prayer, so the set [d, a, b] can't all fit.
  const history = ['a', 'b', 'c', 'e', 'f'].map((person) => ({ role: 'communion', person, date: '2026-11-29' }));
  const res = run([supper()], { sets: [{ id: 'x', people: ['d', 'a', 'b'] }], history });
  assert.deepEqual(who(res, 'communion'), ['d', 'a', 'c', 'e']);
});
