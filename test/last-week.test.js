// "Add last week's text" (LGC-128): which earlier text is offered, and how it
// is added to a box. The link never replaces what is already typed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { lastWeekText, addLastWeek } = require('../modules/bulletin/lib/last-week.js');

test('an empty box fills with last week\'s text', () => {
  assert.equal(addLastWeek('', 'Ann\nBob'), 'Ann\nBob');
  assert.equal(addLastWeek('  \n ', 'Ann\nBob'), 'Ann\nBob');
  assert.equal(addLastWeek(undefined, 'Ann'), 'Ann');
});

test('a box with text keeps it and gets last week\'s appended below', () => {
  assert.equal(addLastWeek('Cy', 'Ann\nBob'), 'Cy\nAnn\nBob');
  assert.equal(addLastWeek('Cy\n\n', 'Ann'), 'Cy\nAnn');
});

test('lines already in the box are skipped, so a second click adds nothing', () => {
  assert.equal(addLastWeek('Bob\nCy', 'Ann\nBob'), 'Bob\nCy\nAnn');
  const once = addLastWeek('Cy', 'Ann\nBob');
  assert.equal(addLastWeek(once, 'Ann\nBob'), once);
  assert.equal(addLastWeek('Ann  ', 'Ann'), 'Ann  ');
  // Blank lines are not copied into a box that has text.
  assert.equal(addLastWeek('Cy', 'Ann\n\n\nBob'), 'Cy\nAnn\nBob');
});

test('the most recent earlier week with text is used, skipping a missed or blank week', () => {
  const weeks = [
    { weekOf: '2026-12-06', prayerRequests: 'Old' },
    { weekOf: '2026-12-13', prayerRequests: '   ' },
    { weekOf: '2026-12-20', prayerRequests: 'Ann' },
    { weekOf: '2026-12-27', prayerRequests: 'This week' },
    { weekOf: '2027-01-03', prayerRequests: 'Later' }
  ];
  const keys = [ 'prayerRequests', 'announcements' ];
  assert.deepEqual(lastWeekText(weeks, '2026-12-27', keys), { prayerRequests: 'Ann' });
  // Two Sundays on (2026-12-27 missing): still finds 12-20.
  assert.deepEqual(lastWeekText(weeks.slice(0, 3), '2027-01-10', keys), { prayerRequests: 'Ann' });
});

test('nothing earlier has text: no entry, so the link is disabled', () => {
  assert.deepEqual(lastWeekText([ { weekOf: '2026-12-20', prayerRequests: 'x' } ], '2026-12-20', [ 'prayerRequests' ]), {});
  assert.deepEqual(lastWeekText([], '2026-12-20', [ 'prayerRequests' ]), {});
});

test('the editor offers the link per box, disabled when there is nothing to add', () => {
  const { handForm } = require('../modules/bulletin/lib/editor.js');
  const html = handForm({}, '2026-12-06', { prayerRequests: 'Ann & "Bob"\nCy' });
  assert.match(html, /data-add-last="prayerRequests" data-last-text="Ann &amp; &quot;Bob&quot;\nCy"/);
  assert.match(html, /disabled title="No earlier week has text for this box\."/);
});
