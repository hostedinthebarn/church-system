const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { MongoClient } = require('mongodb');
const rules = require('../lib/rules.js');
const { e2eMongoUri } = require('./mongo-uri');

const AXE_TAGS = [ 'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa' ];

// The demo events are dated from today (lib/demo-data.js): the elders' meeting
// (members-only) falls 9 days after the coming Sunday and the fellowship meal 13
// days after it, so the Sunday a week after that one has both in its two weeks.
// "Today" is the seed's own (rules.todayIso, a UTC date), not Chicago's: on a
// Sunday evening in Chicago it is already Monday in UTC, the seed's coming Sunday
// is a week later, and a Chicago-based date missed the events (2026-12-06).
function sundayAfterNext() {
  const today = rules.todayIso();
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + (7 - day.getUTCDay()) % 7 + 7);
  return day;
}
const iso = (day, plus = 0) => new Date(day.getTime() + plus * 86400000).toISOString().slice(0, 10);
const DATE = iso(sundayAfterNext());
const OTHER = iso(sundayAfterNext(), 7);
const PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-only-password';

test.describe.configure({ mode: 'serial' });

async function signIn(page) {
  await page.goto('/login');
  await page.locator('input[type="text"], input[name="username"]').first().fill('e2e-admin');
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
}

// Clicks a button that POSTs and then reloads the page (Save, Sign off, Mark
// as printed), and waits for both, so the next step sees what the server
// stored. Without this the next step raced the reload (LGC-73: CI saw empty
// announcements and "Draft" after sign-off).
async function act(page, name, path) {
  await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(`/${path}`) && r.ok()),
    page.waitForEvent('load'),
    page.getByRole('button', { name, exact: true }).click()
  ]);
}

// Sign-off waits while a hand section is empty (LGC-160), so a test that signs
// off types made-up text in the other three sections first.
async function fillHandSections(page) {
  await page.locator('#hand-prayerRequests').fill('Made-up prayer request');
  await page.locator('#hand-devotional').fill('Made-up devotional');
  await page.locator('#hand-figures').fill('Made-up figures');
}

async function save(page, date, text) {
  if (!page.url().endsWith(`/bulletin/${date}/edit`)) {
    await page.goto(`/bulletin/${date}/edit`);
  }
  await page.locator('#hand-announcements').fill(text);
  await fillHandSections(page);
  // The reload is the fresh load: the box then shows what the server stored, not
  // what was typed. (Navigating here instead raced that reload: net::ERR_ABORTED.)
  await act(page, 'Save', `bulletin/${date}/save`);
  await expect(page.locator('#hand-announcements')).toHaveValue(text);
}

test('the screens are for the office; the public sees only a signed-off week', async ({ request }) => {
  for (const suffix of [ '/edit', '/print', '/pdf' ]) {
    const response = await request.get(`/bulletin/${DATE}${suffix}`);
    expect(response.status(), suffix).toBe(404);
  }
  const post = await request.post(`/bulletin/${DATE}/save`, { data: {} });
  expect(post.status()).toBeGreaterThanOrEqual(400);
  expect((await request.get('/bulletin/not-a-date')).status()).toBe(404);
  // A week nobody has saved is not found.
  expect((await request.get(`/bulletin/${iso(sundayAfterNext(), 70)}`)).status()).toBe(404);
});

test('edit screen: fill, save, overflow signal, sign-off rule', async ({ page }) => {
  await signIn(page);
  await page.goto(`/bulletin/${DATE}/edit`);
  // Start from the defaults whatever an earlier run left behind.
  await page.getByLabel('Members-only: put it in the bulletin').uncheck();
  await save(page, DATE, 'Collection today.\n- Thank you for VBS');
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Draft');

  // Roster and calendar are filled in; the members-only event is not there.
  const preview = page.locator('.preview');
  await expect(preview.locator('[data-section="serving"]')).toContainText('Pat Example');
  await expect(preview.locator('[data-section="serving"]')).toContainText('unfilled');
  await expect(preview.locator('[data-section="calendar"]')).toContainText('Fellowship meal');
  await expect(preview.locator('[data-section="calendar"]')).toContainText('CANCELLED');
  await expect(preview.locator('[data-section="calendar"]')).not.toContainText('Elders\' meeting');
  await expect(preview.locator('[data-section="birthdays"]')).toHaveCount(0);

  // Panels fit.
  await expect(page.locator('[data-overflow-status] li').first()).toBeVisible();
  const fits = await page.evaluate(() => window.__bulletinOverflow);
  expect(fits.every(item => item.lines === 0)).toBe(true);

  // Tick the members-only event: it appears after saving.
  await page.getByLabel('Members-only: put it in the bulletin').check();
  await act(page, 'Save', 'save');
  await expect(preview.locator('[data-section="calendar"]')).toContainText('Elders\' meeting');

  // Too much text: the panel is flagged and sign-off is refused.
  const long = Array.from({ length: 80 }, (_, i) => `Announcement line number ${i} with some words`).join('\n\n');
  await page.locator('#hand-announcements').fill(long);
  await act(page, 'Save', 'save');
  await expect(page.locator('#hand-announcements')).toHaveValue(long);
  await expect(page.locator('[data-panel="left"]')).toHaveAttribute('data-overflow', 'true');
  await expect(page.locator('[data-overflow-status]')).toContainText(/left: full by \d+ lines?/);
  // Refused (400): no reload, so wait for the answer and its message only.
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/status') && r.status() === 400),
    page.getByRole('button', { name: 'Sign off', exact: true }).click()
  ]);
  await expect(page.locator('[data-message]')).toContainText('Full: left');
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Draft');

  // Back to a text that fits: sign-off works, then printed.
  await page.locator('#hand-announcements').fill('Collection today.');
  await act(page, 'Save', 'save');
  await expect(page.locator('#hand-announcements')).toHaveValue('Collection today.');
  await act(page, 'Sign off', 'status');
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Signed off');
  await act(page, 'Mark as printed', 'status');
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Printed');
});

test('Sign off is refused while a hand section is empty, and the list says which (LGC-160)', async ({ page }) => {
  await signIn(page);
  const week = iso(sundayAfterNext(), 28);
  await page.goto(`/bulletin/${week}/edit`);
  // A reused database may hold text from an earlier run: start the three boxes empty.
  for (const box of [ 'prayerRequests', 'devotional', 'figures' ]) {
    await page.locator(`#hand-${box}`).fill('');
  }
  await page.locator('#hand-announcements').fill('Made-up announcement');
  await act(page, 'Save', `bulletin/${week}/save`);
  await expect(page.locator('[data-warning="empty-hand"]')).toContainText('Prayer List, Welcome!, Last Sunday');
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/status') && r.status() === 400),
    page.getByRole('button', { name: 'Sign off', exact: true }).click()
  ]);
  await expect(page.locator('[data-message]')).toContainText('Still empty: Prayer List, Welcome!, Last Sunday');
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Draft');
  await fillHandSections(page);
  await act(page, 'Save', `bulletin/${week}/save`);
  await expect(page.locator('[data-warning="empty-hand"]')).toHaveCount(0);
  await act(page, 'Sign off', 'status');
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Signed off');
});

// Flags a saved week's box as text Claude wrote, as the prefill tool leaves it.
async function flagAsClaudes(week, field) {
  const client = await new MongoClient(e2eMongoUri()).connect();
  try {
    const result = await client.db().collection('aposDocs').updateOne({
      type: 'bulletin',
      weekOf: week
    }, {
      $set: {
        drafted: [ {
          _id: `e2e-${field}`,
          metaType: 'arrayItem',
          field,
          carried: '["Made-up announcement"]',
          draftedAt: new Date().toISOString()
        } ]
      }
    });
    expect(result.matchedCount).toBe(1);
  } finally {
    await client.close();
  }
}

test('text Claude wrote: Sign off waits until a person confirms or edits it (LGC-160)', async ({ page }) => {
  await signIn(page);
  const week = iso(sundayAfterNext(), 35);
  await save(page, week, 'Made-up announcement');
  await flagAsClaudes(week, 'announcements');
  await page.reload();
  await expect(page.locator('[data-drafted="announcements"]')).toContainText('not yet checked by a person');
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(violations.map(v => v.id)).toEqual([]);
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/status') && r.status() === 400),
    page.getByRole('button', { name: 'Sign off', exact: true }).click()
  ]);
  await expect(page.locator('[data-message]')).toContainText('Claude wrote text in: Announcements');
  await act(page, 'I have read this and it stays as it is', 'confirm');
  await expect(page.locator('[data-drafted]')).toHaveCount(0);
  await expect(page.locator('#hand-announcements')).toHaveValue('Made-up announcement');

  // Editing the box and then pressing the button works too, and keeps the edit.
  await flagAsClaudes(week, 'announcements');
  await page.reload();
  await page.locator('#hand-announcements').fill('Made-up announcement, edited');
  await act(page, 'I have read this and it stays as it is', 'confirm');
  await expect(page.locator('[data-drafted]')).toHaveCount(0);
  await expect(page.locator('#hand-announcements')).toHaveValue('Made-up announcement, edited');
  await act(page, 'Sign off', 'status');
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Signed off');
});

test('edit screen has no axe violations', async ({ page }) => {
  await signIn(page);
  await page.goto(`/bulletin/${DATE}/edit`);
  await expect(page.locator('[data-overflow-status] li').first()).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
});

test('edit screen: the preview follows typing and ticks before Save, and nothing is stored until Save (LGC-129)', async ({ page }) => {
  await signIn(page);
  await page.goto(`/bulletin/${DATE}/edit`);
  const preview = page.locator('.preview');
  const typed = page.locator('#hand-announcements');
  await expect(page.locator('[data-overflow-status] li').first()).toBeVisible();
  await expect(page.locator('.editor-preview .help')).toContainText('Nothing is saved until you press Save');
  // Clean page: nothing to lose, and Sign off is available.
  const armed = () => page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(await armed()).toBe(false);
  const signOff = page.getByRole('button', { name: 'Sign off', exact: true });
  await expect(signOff).toBeEnabled();

  // Typing shows in the sheet without a Save, and no POST to /save is made.
  const saves = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/save')) { saves.push(r.url()); } });
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/preview') && r.ok()),
    typed.fill('Live words typed here')
  ]);
  await expect(preview.locator('[data-section="announcements"]')).toContainText('Live words typed here');
  expect(saves).toEqual([]);
  // The unsaved state is flagged, and Sign off and Mark as printed wait for Save.
  expect(await armed()).toBe(true);
  await expect(signOff).toBeDisabled();
  await expect(page.locator('[data-save-first]')).toBeVisible();
  // The sheet itself is not a live region: only the message line and the fit list are.
  await expect(page.locator('[data-preview-scale]')).not.toHaveAttribute('aria-live', /.*/);
  await expect(preview).not.toHaveAttribute('aria-live', /.*/);

  // Ticking an event changes the preview too (the elders' meeting is members-only).
  const members = page.getByLabel('Members-only: put it in the bulletin');
  const before = await members.isChecked();
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/preview') && r.ok()),
    (before ? members.uncheck() : members.check())
  ]);
  const calendar = preview.locator('[data-section="calendar"]');
  if (before) {
    await expect(calendar).not.toContainText('Elders\' meeting');
  } else {
    await expect(calendar).toContainText('Elders\' meeting');
  }

  // Too much text: the fit check follows while typing, still unsaved.
  const long = Array.from({ length: 80 }, (_, i) => `Announcement line number ${i} with some words`).join('\n\n');
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/preview') && r.ok()),
    typed.fill(long)
  ]);
  await expect(page.locator('[data-overflow-status]')).toContainText(/left: full by \d+ lines?/);
  await expect(page.locator('[data-panel="left"]')).toHaveAttribute('data-overflow', 'true');
  // Shortening it again clears the signal.
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/preview') && r.ok()),
    typed.fill('Short again')
  ]);
  await expect(page.locator('[data-overflow-status]')).toContainText('left: fits');

  // Axe is clean with unsaved changes on screen.
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);

  // Reload without saving: the typed text is gone, and the saved week is unchanged.
  page.on('dialog', dialog => dialog.accept());
  await page.reload();
  await expect(page.locator('#hand-announcements')).not.toHaveValue(/Short again|Live words/);
  await expect(preview).not.toContainText('Live words typed here');
  await expect(preview).not.toContainText('Short again');
  expect(await armed()).toBe(false);
  await expect(page.getByRole('button', { name: 'Sign off', exact: true })).toBeEnabled();
  expect(saves).toEqual([]);

  // After a real Save the same text is there, and Sign off is available again.
  await typed.fill('Kept after save');
  await expect(signOff).toBeDisabled();
  await act(page, 'Save', 'save');
  await expect(page.locator('#hand-announcements')).toHaveValue('Kept after save');
  await expect(preview.locator('[data-section="announcements"]')).toContainText('Kept after save');
  await expect(page.getByRole('button', { name: 'Sign off', exact: true })).toBeEnabled();
});

test('edit screen: unsaved text is never dropped, and Sign off waits for the saved form\'s own fit check', async ({ page }) => {
  await signIn(page);
  const typed = page.locator('#hand-announcements');
  const signOff = page.getByRole('button', { name: 'Sign off', exact: true });
  const long = Array.from({ length: 80 }, (_, i) => `Announcement line number ${i} with some words`).join('\n\n');
  await save(page, DATE, long);
  await expect(page.locator('[data-panel="left"]')).toHaveAttribute('data-overflow', 'true');

  // Shorten it (fits), then put the saved long text back with the preview held:
  // the fit on screen is the short draft's, so Sign off must wait.
  await typed.fill('Short');
  await expect(page.locator('[data-overflow-status]')).toContainText('left: fits');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/preview', async route => { await held; await route.continue(); });
  await typed.fill(long);
  await expect(page.locator('[data-save-first]')).toBeHidden();
  await expect(signOff).toBeDisabled();
  release();
  await expect(page.locator('[data-overflow-status]')).toContainText(/left: full by \d+ lines?/);
  await expect(signOff).toBeEnabled();
  await page.unroute('**/preview');

  // Typed while a Save is on its way: kept, still flagged, and said.
  let letSave;
  const slow = new Promise(resolve => { letSave = resolve; });
  await page.route('**/save', async route => { await slow; await route.continue(); });
  await typed.fill('First version');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await typed.fill('First version and more');
  letSave();
  await expect(page.locator('[data-message]')).toContainText('Press Save again');
  await expect(typed).toHaveValue('First version and more');
  await expect(signOff).toBeDisabled();
  await page.unroute('**/save');
  await act(page, 'Save', 'save');
  await expect(typed).toHaveValue('First version and more');

  // Signed off, then edited: Back to draft waits too, so it can't drop the text.
  await expect(signOff).toBeEnabled();
  await act(page, 'Sign off', 'status');
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Signed off');
  const back = page.getByRole('button', { name: 'Back to draft', exact: true });
  await expect(back).toBeEnabled();
  await typed.fill('Edited after sign-off');
  await expect(back).toBeDisabled();
  await act(page, 'Save', 'save');
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Draft');
  await expect(typed).toHaveValue('Edited after sign-off');
});

test('edit screen: actions stay in view, warnings link to their fix, preview fits', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/bulletin/${DATE}/edit`);
  const bar = page.locator('.action-bar');
  // Scrolled to the first box, Save and Sign off are still on screen.
  await page.locator('#hand-announcements').scrollIntoViewIfNeeded();
  await expect(bar.getByRole('button', { name: 'Save' })).toBeInViewport();
  await expect(bar.getByRole('button', { name: 'Sign off', exact: true })).toBeInViewport();
  const unfilled = page.locator('[data-warning="unfilled"]');
  if (await unfilled.count()) {
    // One link per month that has empty slots. The bulletin's two Sundays can
    // straddle a month end, and then only the second month may have any
    // (2026-12-14: 12/27 and 1/3), so the expected months come from the warning.
    const text = await unfilled.innerText();
    const name = day => new Date(`${day}T00:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
    const listed = text.split(/Open the roster/)[0];
    const months = [ ...new Set([ DATE, OTHER ].filter(day => listed.includes(name(day))).map(day => day.slice(0, 7))) ];
    expect(months.length).toBeGreaterThan(0);
    const links = unfilled.getByRole('link', { name: 'Open the roster' });
    await expect(links).toHaveCount(months.length);
    for (const [ i, month ] of months.entries()) {
      await expect(links.nth(i)).toHaveAttribute('href', `/roster/${month}`);
    }
  }
  // The preview is scaled into its column, not cut off or scrolled sideways.
  const box = await page.locator('.preview').boundingBox();
  const sheet = await page.locator('[data-preview-scale]').boundingBox();
  expect(sheet.width).toBeLessThanOrEqual(box.width + 1);
  // The section switches are settings, folded away.
  await expect(page.locator('details.settings')).not.toHaveAttribute('open', '');
});

test('there is no web version: /bulletin/<date> is 404 to everyone, and the office still has its pages', async ({ page, request, browser }) => {
  await signIn(page);
  await page.goto(`/bulletin/${DATE}/edit`);
  await page.locator('#hand-prayerRequests').fill('Zed Prayer in hospital');
  await page.locator('#hand-devotional').fill('Made-up devotional');
  await page.locator('#hand-announcements').fill('Made-up announcement');
  await page.locator('#hand-figures').fill('Made-up figures');
  await act(page, 'Save', 'save');
  await expect(page.locator('#hand-prayerRequests')).toHaveValue('Zed Prayer in hospital');
  await act(page, 'Sign off', 'status');
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Signed off');
  // The editor has no Website switch or link.
  await expect(page.getByText(/website/i)).toHaveCount(0);

  // Signed out (a request with no cookies), signed off or draft: 404.
  for (const date of [ DATE, OTHER ]) {
    const response = await request.get(`/bulletin/${date}`);
    expect(response.status()).toBe(404);
    expect(await response.text()).not.toContain('Zed Prayer');
  }
  const anon = await (await browser.newContext({ baseURL: test.info().project.use.baseURL })).newPage();
  expect((await anon.goto(`/bulletin/${DATE}`)).status()).toBe(404);
  await anon.context().close();
  // The office, signed in, gets 404 too, but the print page and PDF work.
  expect((await page.goto(`/bulletin/${DATE}`)).status()).toBe(404);
  expect((await page.goto(`/bulletin/${DATE}/print`)).status()).toBe(200);
  const pdf = await page.request.get(`/bulletin/${DATE}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toContain('pdf');
});

test('Add last week\'s text: fills an empty box, appends to typed text, never saves by itself', async ({ page }) => {
  await signIn(page);
  // An earlier week with a two-line prayer list (this saves DATE back to draft).
  await page.goto(`/bulletin/${DATE}/edit`);
  await page.locator('#hand-prayerRequests').fill('Ann Example\nBob Example');
  await act(page, 'Save', 'save');

  await page.goto(`/bulletin/${OTHER}/edit`);
  const box = page.locator('#hand-prayerRequests');
  await box.fill('');
  const add = page.getByRole('button', { name: /Add last week's text to Prayer/ });
  await expect(add).toBeEnabled();
  await add.click();
  await expect(box).toHaveValue('Ann Example\nBob Example');
  // The preview follows the button as it follows typing, and the text counts as unsaved.
  await expect(page.locator('.preview')).toContainText('Bob Example');
  await expect(page.locator('[data-save-first]')).toBeVisible();

  // Typed text stays; only the lines it lacks are added below; a second click adds nothing.
  await box.fill('Cy Example\nBob Example');
  await add.click();
  await expect(box).toHaveValue('Cy Example\nBob Example\nAnn Example');
  await add.click();
  await expect(box).toHaveValue('Cy Example\nBob Example\nAnn Example');

  // Nothing is stored until Save: reloading drops the added text.
  await page.reload();
  await expect(page.locator('#hand-prayerRequests')).not.toHaveValue(/Ann Example/);

  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
});

test('print page and PDF are two 14 x 8.5 in pages', async ({ page }) => {
  await signIn(page);
  await page.goto(`/bulletin/${DATE}/print`);
  await expect(page.locator('[data-page]')).toHaveCount(2);
  await expect(page.locator('[data-panel]')).toHaveCount(6);
  const size = await page.evaluate(() => {
    const el = document.querySelector('[data-page="outside"]');
    return [ el.offsetWidth, el.offsetHeight ];
  });
  expect(size).toEqual([ 1344, 816 ]);
  // The reading order in the markup differs from the visual order.
  const order = await page.locator('[data-page="outside"] [data-panel]').evaluateAll(
    els => els.map(el => el.getAttribute('data-panel')));
  expect(order).toEqual([ 'cover', 'flap', 'back' ]);
  const x = await page.locator('[data-panel="flap"]').evaluate(el => el.getBoundingClientRect().x);
  const cover = await page.locator('[data-panel="cover"]').evaluate(el => el.getBoundingClientRect().x);
  expect(x).toBeLessThan(cover);

  const response = await page.request.get(`/bulletin/${DATE}/pdf`);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/pdf');
  const body = await response.body();
  expect(body.subarray(0, 5).toString()).toBe('%PDF-');
  const text = body.toString('latin1');
  expect((text.match(/\/Type\s*\/Page[^s]/g) || []).length).toBe(2);
  expect((text.match(/\/MediaBox\s*\[\s*0\s+0\s+1008\s+612\s*\]/g) || []).length).toBe(2);
});

test('the office finds the bulletin: list, this week, links, no admin-bar entry', async ({ page, request }) => {
  // Nobody else sees the list or the shortcut.
  expect((await request.get('/bulletin', { maxRedirects: 0 })).status()).toBe(404);
  expect((await request.get('/bulletin/this-week', { maxRedirects: 0 })).status()).toBe(404);

  await signIn(page);
  // "This week" is the site's own rule, in church time (Chicago).
  const thisWeek = rules.bulletinSunday();

  // The members' toolbar links straight to this week's edit screen; the public
  // menu carries no office pages.
  await page.goto('/');
  await expect(page.locator('#main-nav').getByRole('link', { name: 'This week\'s bulletin' })).toHaveCount(0);
  await page.locator('.member-toolbar').getByRole('link', { name: 'This week\'s bulletin' }).click();
  await expect(page).toHaveURL(new RegExp(`/bulletin/${thisWeek}/edit$`));
  await expect(page.getByRole('button', { name: 'Sign off' })).toBeVisible();
  // The edit screen has a way back.
  await expect(page.getByRole('link', { name: /All bulletins/ })).toHaveAttribute('href', '/bulletin');

  // The list shows nine Sundays with this week marked, and links to each.
  await page.goto('/bulletin');
  await expect(page.locator('tbody tr')).toHaveCount(9);
  const current = page.locator('tr.this-week');
  await expect(current.locator(`time[datetime="${thisWeek}"]`)).toHaveCount(1);
  await expect(current).not.toContainText(thisWeek); // shown as a readable date, not ISO
  await current.getByRole('link', { name: /Open|Start/ }).click();
  await expect(page).toHaveURL(new RegExp(`/bulletin/${thisWeek}/edit$`));

  // Apostrophe's generic Bulletins manager, whose Publish cannot work, is gone.
  await page.goto('/');
  await expect(page.locator('#apos-admin-bar')).toBeVisible();
  await expect(page.locator('#apos-admin-bar').getByText('Bulletins', { exact: true })).toHaveCount(0);
  // The office keeps Pages, Events and Images; our own screens' types are gone.
  const bar = page.locator('#apos-admin-bar');
  for (const gone of [ 'People', 'Households', 'Rosters', 'Away dates', 'Users' ]) {
    await expect(bar.getByText(gone, { exact: true })).toHaveCount(0);
  }
  for (const kept of [ 'Pages', 'Events', 'Images', 'Church setup' ]) {
    await expect(bar.getByText(kept, { exact: true }).first()).toBeVisible();
  }

  const results = await new AxeBuilder({ page: await (async () => { await page.goto('/bulletin'); return page; })() }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
});

// The editor draws the sheet inside its own page, whose styles (.editor's
// 1rem/1.5 text, .editor h3) once leaked into the preview: the panel-fit
// check then said "full by 11 lines" for a week whose PDF had room to spare
// (2026-12-06). The preview must measure exactly as the print page does.
test('the editor preview measures the panels as the print page does', async ({ page }) => {
  await signIn(page);
  const paragraph = 'The ladies class will meet Thursday at 10 am at the building to wrap gifts. Bring scissors and tape; paper is provided.';
  await save(page, OTHER, Array.from({ length: 9 }, () => paragraph).join('\n\n'));

  const measure = async path => {
    await page.goto(`/bulletin/${OTHER}/${path}`);
    await page.waitForFunction(() => Array.isArray(window.__bulletinOverflow));
    return page.evaluate(() => {
      const body = document.querySelector('[data-panel="left"] [data-body]');
      const p = body.querySelector('p');
      const h3 = document.querySelector('.sheet-page h3');
      return {
        overflow: window.__bulletinOverflow,
        used: body.scrollHeight,
        font: window.getComputedStyle(p).font,
        heading: h3 ? window.getComputedStyle(h3).font : null
      };
    });
  };
  const edit = await measure('edit');
  const print = await measure('print');
  expect(edit.font).toBe(print.font);
  expect(edit.heading).toBe(print.heading);
  expect(edit.used).toBe(print.used);
  expect(edit.overflow).toEqual(print.overflow);
});
