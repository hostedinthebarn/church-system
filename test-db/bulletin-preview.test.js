// The bulletin editor's live preview (LGC-129), against a real database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, destroy } = require('./helpers.js');
const { renderPreview } = require('../modules/bulletin/lib/editor.js');

let apos;
let req;

test.before(async () => {
  apos = await start();
  req = apos.task.getReq();
});
test.after(async () => {
  await destroy(apos);
});

// Live preview (LGC-129): POST /bulletin/<date>/preview draws the sheet for
// unsaved boxes and ticks, and stores nothing.
test('the live preview draws unsaved text and ticks, and writes nothing', async () => {
  const day = '2026-11-22';
  await apos.bulletin.save(req, day, { hand: { announcements: 'Saved words' } });
  const before = await apos.doc.db.find({ type: 'bulletin' }).toArray();

  const out = await apos.bulletin.preview(req, day, {
    hand: { announcements: 'Typed but not saved' },
    eventChoices: { 'demo-fellowship-meal': { include: false } }
  });
  assert.match(out.html, /Typed but not saved/);
  assert.doesNotMatch(out.html, /Saved words/);
  assert.equal(typeof out.warnings, 'string');
  assert.equal(typeof out.hasWarnings, 'boolean');
  // The unticked event is out of the preview; the saved week still has it in.
  assert.doesNotMatch(out.html, /Fellowship meal/);
  const saved = await apos.bulletin.model(req, day, await apos.bulletin.findWeek(req, day));
  assert.ok(saved.sections.find(s => s.id === 'calendar').blocks[0].items.some(i => i.id === 'demo-fellowship-meal'));

  // A week nobody has saved previews too, and still creates nothing.
  const fresh = await apos.bulletin.preview(req, '2026-11-29', { hand: { announcements: 'Brand new' } });
  assert.match(fresh.html, /Brand new/);
  assert.ok(!await apos.bulletin.findWeek(req, '2026-11-29'));

  // Nothing stored or changed anywhere.
  const after = await apos.doc.db.find({ type: 'bulletin' }).toArray();
  assert.deepEqual(after, before);
  assert.equal((await apos.bulletin.findWeek(req, day)).announcements, 'Saved words');

  // Junk in the body is ignored the way Save ignores it.
  const junk = await apos.bulletin.preview(req, day, {
    hand: { announcements: 42 },
    eventChoices: 'nope'
  });
  assert.match(junk.html, /Saved words/);
});

test('the preview and Save agree on what the boxes mean', async () => {
  const body = {
    hand: {
      announcements: 'Same words',
      figuresDate: 'not a date'
    },
    eventChoices: { 'demo-elders-meeting': { membersOk: true } }
  };
  const day = '2026-12-06';
  const out = await apos.bulletin.preview(req, day, body);
  await apos.bulletin.save(req, day, body);
  const saved = await apos.bulletin.findWeek(req, day);
  const stored = renderPreview({
    model: await apos.bulletin.model(req, day, saved),
    site: apos.bulletin.sheetSite(),
    date: day
  });
  assert.equal(out.html, stored.html);
  assert.equal(out.warnings, stored.warnings);
});

test('POST /bulletin/<date>/preview is for the office, needs the CSRF token, and rejects a bad date', async () => {
  const day = '2026-11-22';
  const before = await apos.doc.db.countDocuments({ type: 'bulletin' });
  const url = `/bulletin/${day}/preview`;
  const attempt = (path, options) => apos.http.post(path, {
    fullResponse: true,
    body: { hand: { announcements: 'Hello preview' } },
    ...options
  }).catch(e => e);

  // Signed out: refused (no session, so no CSRF token either).
  const anon = await attempt(url, { jar: apos.http.jar() });
  assert.ok(anon.status >= 400, `signed out got ${anon.status}`);

  // A member who is not office staff: refused.
  const member = apos.http.jar();
  await apos.user.insert(req, {
    ...apos.user.newInstance(),
    title: 'Plain member',
    username: 'preview-member',
    email: 'preview-member@example.com',
    role: 'guest',
    password: 'a-long-test-password-1'
  });
  await apos.http.post('/api/v1/@apostrophecms/login/login', {
    jar: member,
    body: {
      username: 'preview-member',
      password: 'a-long-test-password-1',
      session: true
    }
  });
  // A page load sets the CSRF cookie that apos.http then sends as the header.
  await apos.http.get('/', { jar: member });
  assert.equal((await attempt(url, { jar: member })).status, 403);

  // Office: gets the sheet.
  await apos.user.insert(req, {
    ...apos.user.newInstance(),
    title: 'Office',
    username: 'preview-office',
    email: 'preview-office@example.com',
    role: 'admin',
    password: 'a-long-test-password-2'
  });
  const jar = apos.http.jar();
  await apos.http.post('/api/v1/@apostrophecms/login/login', {
    jar,
    body: {
      username: 'preview-office',
      password: 'a-long-test-password-2',
      session: true
    }
  });
  // A page load sets the CSRF cookie that apos.http then sends as the header.
  await apos.http.get('/', { jar: jar });
  const ok = await attempt(url, { jar });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['cache-control'], 'no-store');
  assert.match(ok.body.html, /Hello preview/);
  assert.match(ok.body.warnings, /\S/);

  // The same signed-in session without the CSRF cookie: refused, nothing drawn.
  const cookies = await jar.getCookies(`${apos.http.getBase()}/`);
  assert.ok(cookies.some(cookie => cookie.key === apos.csrfCookieName), 'the signed-in jar has a CSRF cookie');
  const send = list => fetch(`${apos.http.getBase()}${url}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: list.map(cookie => `${cookie.key}=${cookie.value}`).join('; ')
    },
    body: JSON.stringify({ hand: { announcements: 'No token' } })
  });
  assert.equal((await send(cookies.filter(cookie => cookie.key !== apos.csrfCookieName))).status, 403);
  assert.equal((await send(cookies)).status, 200);

  assert.equal((await attempt('/bulletin/not-a-date/preview', { jar })).status, 404);
  // Nothing was stored by any of it.
  assert.equal(await apos.doc.db.countDocuments({ type: 'bulletin' }), before);
});
