import './clock.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  datesIn, announcementItems, carryOver, emptyHandSections, draftedHandSections, buildBulletin
} from '../src/index.js';

// Made-up text only.
const LAST = '2026-12-06';
const THIS = '2026-12-13';

test('datesIn reads month names, ordinals, ranges and m/d, and guesses the year from the week it was typed for', () => {
  assert.deepEqual(datesIn('Potluck on Dec 19th at noon', LAST), [ '2026-12-19' ]);
  assert.deepEqual(datesIn('Retreat December 19-21', LAST), [ '2026-12-19', '2026-12-21' ]);
  assert.deepEqual(datesIn('Meeting 12/20', LAST), [ '2026-12-20' ]);
  assert.deepEqual(datesIn('Meeting 12/20/2026', LAST), [ '2026-12-20' ]);
  assert.deepEqual(datesIn('Sign-up by 1/10/27', LAST), [ '2027-01-10' ]);
  // Typed in December, "Jan 3" means next January; "Nov 29" typed in December is last week.
  assert.deepEqual(datesIn('Cleanup Jan 3', LAST), [ '2027-01-03' ]);
  assert.deepEqual(datesIn('Thanks for Nov 29', LAST), [ '2026-11-29' ]);
  assert.deepEqual(datesIn('Feb 30 is not a day, and 13/40 is not a date', LAST), []);
  assert.deepEqual(datesIn('Class at 6:30 pm in room 12', LAST), []);
  assert.deepEqual(datesIn('May 4th, 2027', LAST), [ '2027-05-04' ]);
  // A range whose end isn't after its start is just the first date.
  assert.deepEqual(datesIn('Dec 19-5', LAST), [ '2026-12-19' ]);
});

test('announcementItems: a paragraph is one item, each "- " line of a list is its own', () => {
  const items = announcementItems('First line\ncontinues\n\n- one\n- two\n\n\nLast');
  assert.deepEqual(items.map(item => item.text), [ 'First line\ncontinues', '- one', '- two', 'Last' ]);
  assert.equal(items[1].block, items[2].block);
  assert.notEqual(items[0].block, items[1].block);
  assert.deepEqual(announcementItems('  \n\n '), []);
  assert.deepEqual(announcementItems(undefined), []);
});

test('carryOver keeps dated items until their date has passed, and undated items, exactly as typed', () => {
  const previousText = [
    'Welcome our guests today.',
    'Potluck Dec 13th after services.',
    'Cleanup day Nov 28',
    '- Choir practice 12/17',
    '- Bake sale Dec 6',
    'Work day Dec 12-14'
  ].join('\n\n');
  const result = carryOver({ previousText, previousWeek: LAST, weekOf: THIS });
  assert.deepEqual(result.carried, [
    'Welcome our guests today.',
    'Potluck Dec 13th after services.',
    '- Choir practice 12/17',
    'Work day Dec 12-14'
  ]);
  assert.deepEqual(result.dropped, [ 'Cleanup day Nov 28', '- Bake sale Dec 6' ]);
  assert.equal(result.text, 'Welcome our guests today.\n\nPotluck Dec 13th after services.\n\n- Choir practice 12/17\n\nWork day Dec 12-14');
});

test('carryOver keeps a list together, and carries nothing from text that has all lapsed', () => {
  const list = carryOver({ previousText: '- A Dec 20\n- B Dec 21', previousWeek: LAST, weekOf: THIS });
  assert.equal(list.text, '- A Dec 20\n- B Dec 21');
  const lapsed = carryOver({ previousText: 'Dec 1 supper', previousWeek: LAST, weekOf: THIS });
  assert.deepEqual(lapsed, { text: '', carried: [], dropped: [ 'Dec 1 supper' ] });
  assert.deepEqual(carryOver({ previousText: '', previousWeek: LAST, weekOf: THIS }), { text: '', carried: [], dropped: [] });
});

test('an item dated on the new Sunday itself still carries', () => {
  const result = carryOver({ previousText: 'Baptism Dec 13', previousWeek: LAST, weekOf: THIS });
  assert.deepEqual(result.carried, [ 'Baptism Dec 13' ]);
});

test('emptyHandSections: a section is empty when none of its text boxes has text; the date box does not count', () => {
  const none = emptyHandSections({ figuresDate: '2026-12-06' });
  assert.deepEqual(none.map(section => section.id), [ 'prayer', 'cover', 'announcements', 'figures' ]);
  const some = emptyHandSections({
    shutIns: 'Someone', devotional: '   ', announcements: 'Hello', figures: ''
  });
  assert.deepEqual(some.map(section => section.id), [ 'cover', 'figures' ]);
  assert.deepEqual(emptyHandSections({ devotional: 'x', prayerRequests: 'y', announcements: 'z', figures: 'w' }), []);
  // The church can list sections it may leave empty.
  assert.deepEqual(emptyHandSections({}, undefined, [ 'prayer', 'figures' ]).map(section => section.id), [ 'cover', 'announcements' ]);
});

test('buildBulletin warns about empty hand sections and about boxes still drafted by Claude', () => {
  const model = buildBulletin({
    weekOf: THIS,
    hand: { announcements: 'Hello', figures: '1' },
    drafted: [ { field: 'announcements', carried: [ 'a', 'b' ] }, { field: 'unknownBox', carried: [] }, { field: 'devotional', carried: [ 'x' ] }, { field: 'figures' } ]
  });
  const empty = model.warnings.find(w => w.code === 'empty-hand');
  assert.deepEqual(empty.sections, [ 'prayer', 'cover' ]);
  assert.match(empty.message, /Prayer List, Welcome!/);
  const drafted = model.warnings.find(w => w.code === 'drafted');
  assert.match(drafted.message, /Announcements \(2 items carried over from last week\); unknownBox; Devotional \(1 item carried over from last week\); Attendance and giving figures\./);
  const full = buildBulletin({
    weekOf: THIS,
    hand: { prayerRequests: 'p', devotional: 'd', announcements: 'a', figures: 'f' }
  });
  assert.ok(!full.warnings.some(w => w.code === 'empty-hand' || w.code === 'drafted'));
  const optional = buildBulletin({ weekOf: THIS, hand: {}, optionalSections: [ 'prayer', 'cover', 'announcements', 'figures' ] });
  assert.ok(!optional.warnings.some(w => w.code === 'empty-hand'));
});

test('fractions, grades and the verb "may" are not dates; when unsure the item is kept (LGC-160)', () => {
  assert.deepEqual(datesIn('Bring 1/2 cup of flour', '2027-03-07'), []);
  assert.deepEqual(datesIn('5/6 grade meets in the hall', '2027-03-07'), []);
  assert.deepEqual(datesIn('may 3 people sign up', '2027-03-07'), []);
  assert.deepEqual(datesIn('May 3 people are needed', '2027-03-07'), []);
  assert.deepEqual(datesIn('We march 4 times around', '2027-03-07'), []);
  assert.deepEqual(datesIn('Dec 190 sign', LAST), []);
  // Real dates in the same forms still count.
  assert.deepEqual(datesIn('Picnic May 3 at noon', '2027-03-07'), [ '2027-05-03' ]);
  assert.deepEqual(datesIn('Picnic May 3.', '2027-03-07'), [ '2027-05-03' ]);
  assert.deepEqual(datesIn('Picnic 5/6 at 6:00', '2027-03-07'), [ '2027-05-06' ]);
  assert.deepEqual(datesIn('Picnic 5/6', '2027-03-07'), [ '2027-05-06' ]);
  assert.deepEqual(datesIn('Picnic 5/6, bring chairs', '2027-03-07'), [ '2027-05-06' ]);
  assert.deepEqual(datesIn('Picnic 5/6 Bring chairs', '2027-03-07'), [ '2027-05-06' ]);
  assert.deepEqual(datesIn('Picnic 5/6 through 5/8', '2027-03-07'), [ '2027-05-06', '2027-05-08' ]);
  const kept = carryOver({
    previousText: '- 1/2 cup of flour\n- 5/6 grade class\n- Supper Mar 8',
    previousWeek: '2027-03-07',
    weekOf: '2027-03-14'
  });
  assert.deepEqual(kept.carried, [ '- 1/2 cup of flour', '- 5/6 grade class' ]);
  assert.deepEqual(kept.dropped, [ '- Supper Mar 8' ]);
});

test('draftedHandSections names the printed hand sections Claude wrote in', () => {
  assert.deepEqual(draftedHandSections([ 'announcements', 'figures' ]).map(item => item.id), [ 'announcements', 'figures' ]);
  assert.deepEqual(draftedHandSections([ 'nonsense' ]), []);
  assert.deepEqual(draftedHandSections(), []);
});

test('an item with several days in one month is kept until the last of them (LGC-160)', () => {
  assert.deepEqual(datesIn('Class Jan 4, 11, 18 and 25', LAST), [ '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25' ]);
  assert.deepEqual(datesIn('Bake sale Dec 19 & 26', LAST), [ '2026-12-19', '2026-12-26' ]);
  assert.deepEqual(datesIn('Retreat 12/19-21', LAST), [ '2026-12-19', '2026-12-21' ]);
  assert.deepEqual(datesIn('Retreat Dec 19-21 and 28th', LAST), [ '2026-12-19', '2026-12-21', '2026-12-28' ]);
  assert.deepEqual(datesIn('Choir 12/12 and 12/19', LAST), [ '2026-12-12', '2026-12-19' ]);
  // A time is not another day, and neither is a smaller number.
  assert.deepEqual(datesIn('Supper Dec 5, 6 pm', LAST), [ '2026-12-05' ]);
  assert.deepEqual(datesIn('Supper Dec 5, 6:30', LAST), [ '2026-12-05' ]);
  assert.deepEqual(datesIn('Supper Dec 5 and 6 p.m. singing', LAST), [ '2026-12-05' ]);
  assert.deepEqual(datesIn('Supper Dec 19, 4 tables', LAST), [ '2026-12-19' ]);
  const week = carryOver({ previousText: 'Class Dec 9, 16 and 23', previousWeek: LAST, weekOf: THIS });
  assert.deepEqual(week.carried, [ 'Class Dec 9, 16 and 23' ]);
  const after = carryOver({ previousText: 'Class Dec 9, 16 and 23', previousWeek: LAST, weekOf: '2026-12-27' });
  assert.deepEqual(after.dropped, [ 'Class Dec 9, 16 and 23' ]);
});
