// "Fill the bulletin box" from a published blog post (LGC-228), against a real
// database. Made-up text only. The box is Announcements, the week is the
// Sunday on or after the post's date, and the text goes after what is there.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, destroy } = require('./helpers.js');
const { fillFromPost } = require('../modules/bulletin/lib/from-post.js');

const BASE = 'http://localhost:3000';
let apos;
let req;
let draftReq;
let serial = 0;
let first;

test.before(async () => {
  apos = await start({
    '@apostrophecms/page': {
      options: {
        types: [ {
          name: '@apostrophecms/home-page',
          label: 'Home'
        }, {
          name: 'blog-page',
          label: 'Blog'
        } ]
      }
    }
  }, { baseUrl: BASE });
  req = apos.task.getReq();
  draftReq = apos.task.getReq({ mode: 'draft' });
  const home = await apos.page.find(req, { slug: '/' }).toObject();
  await apos.page.insert(req, home._id, 'lastChild', {
    ...apos.modules['blog-page'].newInstance(),
    title: 'Blog',
    slug: '/blog',
    visibility: 'public'
  });
});
test.after(async () => {
  await destroy(apos);
});

const bulletin = () => apos.bulletin;
const posts = () => apos.modules['blog-post'];

// A post, published (the default request) or a draft that was never published.
async function post({ publishedOn, summary = 'Made-up weekly update.', published = true }) {
  serial += 1;
  return posts().insert(published ? req : draftReq, {
    ...posts().newInstance(),
    title: `Update ${serial}`,
    publishedOn,
    summary,
    visibility: 'public'
  });
}
const countWeeks = () => apos.doc.db.countDocuments({ type: 'bulletin' });

test('a draft that was never published writes nothing: no bulletin is made', async () => {
  const draft = await post({ publishedOn: '2026-12-30', published: false });
  assert.equal(await countWeeks(), 0);
  await assert.rejects(() => fillFromPost(bulletin(), req, draft._id), /Publish the post first/);
  await assert.rejects(() => fillFromPost(bulletin(), req, draft.aposDocId), /Publish the post first/);
  await assert.rejects(() => fillFromPost(bulletin(), req, 'no-such-post'), /Publish the post first/);
  await assert.rejects(() => fillFromPost(bulletin(), req, ''), /Publish the post first/);
  assert.equal(await countWeeks(), 0);
});

test('a published post fills Announcements for the Sunday on or after its date, flagged as unconfirmed', async () => {
  // A Wednesday: its Sunday is 2027-01-03, over the new year.
  const made = await post({ publishedOn: '2026-12-30', summary: '  Supper moves\nto the hall.  ' });
  first = made;
  const result = await fillFromPost(bulletin(), req, made._id);
  assert.deepEqual(result, {
    weekOf: '2027-01-03',
    postId: made.aposDocId,
    box: 'announcements',
    action: 'filled'
  });
  const doc = await bulletin().findWeek(req, '2027-01-03');
  const url = `${BASE}/blog/update-${serial}`;
  assert.equal(doc.announcements, `Supper moves to the hall.\n${url}`);
  assert.equal(doc.status, 'draft');
  assert.deepEqual(bulletin().draftedList(doc), [ {
    field: 'announcements',
    carried: []
  } ]);
  // The edit screen's warning, and sign-off's own list, both name the box.
  const model = await bulletin().model(req, '2027-01-03', doc);
  assert.match(model.warnings.find(w => w.code === 'drafted').message, /Announcements/);
  assert.deepEqual(bulletin().unreadHand(doc).map(s => s.title), [ 'Announcements' ]);
  // No other box was written.
  for (const key of [ 'prayerRequests', 'continuePraying', 'shutIns', 'military', 'devotional', 'figures' ]) {
    assert.ok(!doc[key], key);
  }
  assert.equal(await countWeeks(), 1);
});

test('the same post again changes nothing, byte for byte', async () => {
  const before = await bulletin().findWeek(req, '2027-01-03');
  // The editor's own id is the draft's.
  const again = await fillFromPost(bulletin(), req, `${first.aposDocId}:en:draft`);
  assert.equal(again.action, 'already');
  const after = await bulletin().findWeek(req, '2027-01-03');
  assert.equal(after.announcements, before.announcements);
  assert.equal(after.updatedAt.getTime(), before.updatedAt.getTime());
  assert.equal(await countWeeks(), 1);
});

test('a Sunday post keeps its own Sunday, and text already in the box is kept, with the new item after it', async () => {
  await bulletin().save(req, '2027-01-10', { hand: { announcements: 'Typed by the office.\n\n- Choir 1/14' } });
  const made = await post({ publishedOn: '2027-01-10', summary: 'Second update.' });
  const result = await fillFromPost(bulletin(), req, made._id);
  assert.equal(result.weekOf, '2027-01-10');
  const doc = await bulletin().findWeek(req, '2027-01-10');
  assert.equal(doc.announcements, `Typed by the office.\n\n- Choir 1/14\n\nSecond update.\n${BASE}/blog/update-${serial}`);
  assert.deepEqual(bulletin().draftedList(doc).map(item => item.field), [ 'announcements' ]);
});

test('a person editing the box, or confirming it, clears the flag', async () => {
  const edited = await bulletin().save(req, '2027-01-10', {
    hand: { announcements: 'Rewritten by the office.' }
  });
  assert.deepEqual(bulletin().draftedList(edited), []);
  // Fill again, then confirm without editing.
  const made = await post({ publishedOn: '2027-01-08', summary: 'Third update.' });
  await fillFromPost(bulletin(), req, made._id);
  assert.deepEqual(bulletin().draftedList(await bulletin().findWeek(req, '2027-01-10')).map(i => i.field), [ 'announcements' ]);
  const confirmed = await bulletin().confirmDrafted(req, '2027-01-10', 'announcements');
  assert.deepEqual(bulletin().draftedList(confirmed), []);
  assert.match(confirmed.announcements, /Rewritten by the office\.\n\nThird update\./);
});

test('sign-off is refused while the box is flagged, and filling never signs off or prints', async () => {
  const made = await post({ publishedOn: '2027-01-17', summary: 'Fourth update.' });
  await fillFromPost(bulletin(), req, made._id);
  // Everything else is typed, so only the flag stands in the way.
  await bulletin().save(req, '2027-01-17', {
    hand: {
      prayerRequests: 'Made-up request',
      devotional: 'Made-up thought',
      figures: 'Made-up figures'
    }
  });
  await assert.rejects(
    () => bulletin().setStatus(req, '2027-01-17', {
      status: 'signedOff',
      overflow: [ {
        panel: 'left',
        lines: 0
      } ]
    }),
    /Claude wrote text in: Announcements/
  );
  assert.equal((await bulletin().findWeek(req, '2027-01-17')).status, 'draft');
});

test('a signed-off or printed week is refused and left exactly as it is', async () => {
  for (const status of [ 'signedOff', 'printed' ]) {
    const date = status === 'signedOff' ? '2027-01-24' : '2027-01-31';
    await bulletin().save(req, date, {
      hand: {
        announcements: 'Typed and done.',
        prayerRequests: 'Made-up request',
        devotional: 'Made-up thought',
        figures: 'Made-up figures'
      }
    });
    await bulletin().setStatus(req, date, {
      status: 'signedOff',
      overflow: [ {
        panel: 'left',
        lines: 0
      } ]
    });
    if (status === 'printed') {
      await bulletin().setStatus(req, date, { status });
    }
    const before = await bulletin().findWeek(req, date);
    const made = await post({ publishedOn: date, summary: `Update for ${status}.` });
    await assert.rejects(() => fillFromPost(bulletin(), req, made._id), /already signed off or printed/);
    const after = await bulletin().findWeek(req, date);
    assert.equal(after.status, status);
    assert.equal(after.announcements, 'Typed and done.');
    assert.equal(after.updatedAt.getTime(), before.updatedAt.getTime());
    assert.deepEqual(bulletin().draftedList(after), []);
  }
});

test('a post with no summary, or one that is too long, writes nothing', async () => {
  const weeks = await countWeeks();
  const none = await post({ publishedOn: '2027-02-03', summary: '' });
  await assert.rejects(() => fillFromPost(bulletin(), req, none._id), /Add a summary to the post first/);
  const blank = await post({ publishedOn: '2027-02-03', summary: '   ' });
  await assert.rejects(() => fillFromPost(bulletin(), req, blank._id), /Add a summary to the post first/);
  // The field stops 301 characters, so put one in directly to test the second check.
  const long = await post({ publishedOn: '2027-02-03', summary: 'Short for now.' });
  await apos.doc.db.updateMany({ aposDocId: long.aposDocId }, { $set: { summary: 'x'.repeat(301) } });
  await assert.rejects(() => fillFromPost(bulletin(), req, long._id), /longer than 300 characters/);
  assert.equal(await countWeeks(), weeks);
});

test('the summary may be 300 characters, and the address is the site\'s own, never a made-up host', async () => {
  const full = await post({ publishedOn: '2027-02-10', summary: 'y'.repeat(300) });
  await fillFromPost(bulletin(), req, full._id);
  const doc = await bulletin().findWeek(req, '2027-02-14');
  const [ summary, url ] = doc.announcements.split('\n');
  assert.equal(summary.length, 300);
  assert.equal(url, `${BASE}/blog/update-${serial}`);
});

test('the module never changes a status itself: its source has no sign-off or print call', () => {
  const source = require('node:fs').readFileSync(require.resolve('../modules/bulletin/lib/from-post.js'), 'utf8')
    .replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(source, /setStatus|status\s*=\s*['"](signedOff|printed)/);
});
