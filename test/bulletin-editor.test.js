// The bulletin editor's typed-in boxes: a section with one box has no group
// title above it, so its name isn't shown twice; a section with several keeps one.
const test = require('node:test');
const assert = require('node:assert/strict');
const { handForm } = require('../modules/bulletin/lib/editor.js');

test('one-box sections have no legend; multi-box sections keep theirs', async () => {
  const logic = await import('../packages/bulletin-logic/src/index.js');
  const html = handForm({}, '2026-12-06');
  const counts = new Map();
  for (const field of logic.handFields()) {
    counts.set(field.section, (counts.get(field.section) || 0) + 1);
  }
  for (const [ id, n ] of counts) {
    const section = logic.SECTIONS.find(s => s.id === id);
    const legend = `<legend>${section.title}</legend>`;
    if (n === 1) {
      assert.ok(!html.includes(legend), `${id} (1 box) should have no legend`);
      const field = logic.handFields().find(f => f.section === id);
      const framed = new RegExp(`<fieldset class="single"><p><label for="hand-${field.key}">`);
      assert.ok(framed.test(html), `${id} (1 box) should keep the framed group, label first`);
    } else {
      assert.ok(html.includes(legend), `${id} (${n} boxes) should keep its legend`);
    }
  }
  assert.ok([ ...counts.values() ].some(n => n === 1), 'the test needs a one-box section');
  assert.ok([ ...counts.values() ].some(n => n > 1), 'the test needs a multi-box section');
});

test('a one-box group label is bold, like a group title', () => {
  const { renderEditor } = require('../modules/bulletin/lib/editor.js');
  assert.equal(typeof renderEditor, 'function');
  const src = require('node:fs').readFileSync(require.resolve('../modules/bulletin/lib/editor.js'), 'utf8');
  assert.match(src, /fieldset\.single label \{ font-weight: 700; \}/);
});

test('every box still has its own label', async () => {
  const logic = await import('../packages/bulletin-logic/src/index.js');
  const html = handForm({}, '2026-12-06');
  for (const field of logic.handFields()) {
    assert.ok(html.includes(`<label for="hand-${field.key}">`), `${field.key} lost its label`);
  }
});

// Live preview (LGC-129).
test('the warnings list reads the same on the page and in the live preview', () => {
  const { warningsHtml, S } = require('../modules/bulletin/lib/editor.js');
  assert.match(warningsHtml({ warnings: [] }, '2026-12-06'), new RegExp(S.nothingToCheck));
  const html = warningsHtml({
    warnings: [
      {
        code: 'unfilled',
        message: 'Two <slots> are unfilled',
        dates: [ '2026-12-06' ]
      },
      {
        code: 'figures-date',
        message: 'Figures are old'
      }
    ]
  }, '2026-12-06');
  assert.match(html, /<ul data-bulletin-warnings>/);
  assert.match(html, /Two &lt;slots&gt; are unfilled/);
  assert.match(html, /href="\/roster\/2026-12"/);
  assert.match(html, /href="#hand-figuresDate"/);
});

test('the help text says nothing is saved until Save, and the sheet is not a live region', () => {
  const { S } = require('../modules/bulletin/lib/editor.js');
  assert.match(S.previewHelp, /as you type/i);
  assert.match(S.previewHelp, /Nothing is saved until you press Save/);
  assert.doesNotMatch(S.previewHelp, /when you save/i);
  const src = require('node:fs').readFileSync(require.resolve('../modules/bulletin/lib/editor.js'), 'utf8');
  // The only live regions are the message line and the fit list.
  const live = src.match(/aria-live/g) || [];
  assert.equal(live.length, 2);
  assert.doesNotMatch(src, /data-preview-scale[^>]*aria-live/);
  // Sign off and Mark as printed wait for a Save.
  assert.match(src, /data-status="signedOff" data-needs-saved/);
  assert.match(src, /data-status="printed" data-needs-saved/);
  assert.match(src, /beforeunload/);
});

test('the editor has no Website switch or link (LGC-143)', () => {
  const src = require('node:fs').readFileSync(require.resolve('../modules/bulletin/lib/editor.js'), 'utf8');
  assert.ok(!/website/i.test(src));
});

test('a box drafted by Claude is flagged under the box, with the carried items escaped (LGC-160)', () => {
  const html = handForm({ announcements: 'Hello' }, '2026-12-06', {}, [
    { field: 'announcements', carried: [ 'Potluck <b>Dec 20</b>', '- Choir' ] }
  ]);
  assert.match(html, /data-drafted="announcements"/);
  assert.match(html, /Drafted by Claude, not yet checked by a person/);
  assert.match(html, /<li>Potluck &lt;b&gt;Dec 20&lt;\/b&gt;<\/li><li>- Choir<\/li>/);
  assert.equal((html.match(/data-drafted=/g) || []).length, 1);
  // The person can confirm a box they have read and want unchanged.
  assert.match(html, /<button type="button" class="linkish" data-confirm="announcements">I have read this and it stays as it is<\/button>/);
  assert.ok(!handForm({}, '2026-12-06').includes('data-drafted'));
  // A flag with nothing carried says only that it was drafted.
  assert.ok(!handForm({}, '2026-12-06', {}, [ { field: 'devotional', carried: [] } ]).includes('<ul>'));
});
