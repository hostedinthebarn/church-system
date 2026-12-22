// The office calendar editor (LGC-118) in a real browser: add a repeating
// event from the month, change its time for "this and following", cancel one,
// delete the rest of the series, and keep it office-only and axe-clean.
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

const AXE_TAGS = [ 'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa' ];
const PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-only-password';
const auth = name => path.join(__dirname, '.auth', `${name}.json`);
// A month far from the seeded demo events, so only the test's own show.
const MONTH = '2031-03-05';

test.describe.configure({ mode: 'serial' });

async function signIn(page) {
  await page.goto('/login');
  await page.locator('input[type="text"], input[name="username"]').first().fill('e2e-admin');
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
}

async function noAxeViolations(page) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

test('the editor is for the office only', async ({ request }) => {
  expect((await request.get('/calendar/edit')).status()).toBe(404);
  expect((await request.get('/calendar/edit/range?from=2031-03-01&to=2031-03-31')).status()).toBe(404);
  expect((await request.post('/calendar/edit/create', { data: { title: 'x' } })).status()).toBeGreaterThanOrEqual(400);
});

test.describe('a member', () => {
  test.use({ storageState: auth('member') });
  test('is refused', async ({ page }) => {
    const response = await page.goto('/calendar/edit');
    expect(response.status()).toBe(403);
    await page.goto('/');
    await expect(page.locator('.member-toolbar').getByRole('link', { name: 'Events' })).toHaveCount(0);
  });
});

test('add a weekly event, move its time for this and following, cancel one, delete the rest', async ({ page }) => {
  const title = `Choir practice ${Date.now()}`;
  const chip = day => page.locator(`[data-day="${day}"] .evo-chip`, { hasText: title });
  const settle = () => page.waitForFunction(() => !document.querySelector('[data-evo-grid][aria-busy]'));
  const saved = async () => {
    await expect(page.locator('[data-evo-dialog]')).not.toBeVisible();
    await settle();
  };
  const scope = async value => {
    await page.locator(`.evo-scopes input[value="${value}"]`).check();
    await page.getByRole('button', { name: 'OK' }).click();
    await saved();
  };

  await page.setViewportSize({
    width: 1280,
    height: 900
  });
  await signIn(page);
  await page.goto(`/calendar/edit?view=month&date=${MONTH}`);
  await expect(page.locator('[data-evo-label]')).toHaveText('March 2031');
  await noAxeViolations(page);

  // Add it from the day's "+": the form opens on that date.
  await page.locator('[data-day="2031-03-05"] .evo-add').click();
  await expect(page.locator('input[name="startDate"]')).toHaveValue('2031-03-05');
  await page.locator('input[name="title"]').fill(title);
  await page.locator('input[name="startTime"]').fill('18:00');
  await page.locator('input[name="endTime"]').fill('19:00');
  await expect(page.locator('select[name="repeat"] option[value="weekly"]')).toHaveText('Every Wednesday');
  await expect(page.locator('select[name="repeat"] option[value="nth-weekday"]')).toHaveText('The first Wednesday of each month');
  await page.locator('select[name="repeat"]').selectOption('weekly');
  await page.locator('select[name="repeatEnds"]').selectOption('count');
  await page.locator('input[name="repeatCount"]').fill('6');
  await noAxeViolations(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await saved();
  for (const day of [ '2031-03-05', '2031-03-12', '2031-03-19', '2031-03-26', '2031-04-02' ]) {
    await expect(chip(day)).toContainText('6:00');
  }

  // A time change asks; "this and following" from the 12th leaves the 5th.
  await chip('2031-03-12').click();
  await expect(page.locator('[data-evo-dialog]')).toContainText('Every Wednesday');
  await noAxeViolations(page);
  await page.getByRole('button', { name: 'Edit event' }).click();
  await page.locator('input[name="startTime"]').fill('18:30');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.evo-scopes')).toBeVisible();
  await scope('following');
  await expect(chip('2031-03-05')).toContainText('6:00');
  await expect(chip('2031-03-12')).toContainText('6:30');
  await expect(chip('2031-03-26')).toContainText('6:30');

  // Cancel the 19th only: struck through there, nowhere else.
  await chip('2031-03-19').click();
  await page.getByRole('button', { name: 'Cancel event' }).click();
  await scope('this');
  await expect(chip('2031-03-19')).toHaveClass(/is-cancelled/);
  await expect(chip('2031-03-26')).not.toHaveClass(/is-cancelled/);

  // Delete this and following from the 26th: the rest of March and April go.
  await chip('2031-03-26').click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await scope('following');
  await expect(chip('2031-03-26')).toHaveCount(0);
  await expect(chip('2031-04-02')).toHaveCount(0);
  await expect(chip('2031-03-19')).toHaveCount(1);
  await page.locator('[data-evo-next]').click();
  await settle();
  await expect(page.locator('.evo-chip', { hasText: title })).toHaveCount(0);

  // The public calendar shows what's left, cancelled one included.
  await page.goto('/calendar?month=2031-03');
  await expect(page.locator('main')).toContainText(title);

  // Google gets one Event for the series (its next occurrence, the 5th), plus
  // the cancelled 19th; not one per week.
  const graph = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent())['@graph'];
  const ours = graph.filter(node => node.name === title);
  expect(ours.map(node => node.startDate.slice(0, 10)).sort()).toEqual([ '2031-03-05', '2031-03-19' ]);
  expect(ours.find(node => node.startDate.startsWith('2031-03-19')).eventStatus).toBe('https://schema.org/EventCancelled');
});

test('a one-off: edit the date, then delete it', async ({ page }) => {
  const title = `Photo day ${Date.now()}`;
  await page.setViewportSize({
    width: 1280,
    height: 900
  });
  await signIn(page);
  await page.goto(`/calendar/edit?view=week&date=${MONTH}`);
  await page.locator('[data-day="2031-03-06"] .evo-add').click();
  await page.locator('input[name="title"]').fill(title);
  await page.locator('input[name="allDay"]').check();
  await expect(page.locator('input[name="startTime"]')).toBeHidden();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('[data-evo-dialog]')).not.toBeVisible();
  const chip = page.locator('.evo-chip', { hasText: title });
  await expect(chip).toHaveClass(/is-allday/);

  await chip.click();
  await page.getByRole('button', { name: 'Edit event' }).click();
  await page.locator('input[name="startDate"]').fill('2031-03-07');
  await page.getByRole('button', { name: 'Save' }).click();
  // A one-off doesn't ask "this or all".
  await expect(page.locator('[data-evo-dialog]')).not.toBeVisible();
  await expect(page.locator('[data-day="2031-03-07"] .evo-chip', { hasText: title })).toHaveCount(1);

  await page.locator('[data-day="2031-03-07"] .evo-chip', { hasText: title }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('[data-evo-dialog]')).toContainText(`Delete "${title}"?`);
  await page.locator('[data-evo-dialog]').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('[data-evo-dialog]')).not.toBeVisible();
  await expect(chip).toHaveCount(0);
});

test('a form error names the field and keeps the form open', async ({ page }) => {
  await signIn(page);
  await page.goto(`/calendar/edit?view=month&date=${MONTH}`);
  await page.locator('[data-evo-new]').click();
  await page.locator('input[name="title"]').fill('Backwards');
  await page.locator('input[name="startTime"]').fill('19:00');
  await page.locator('input[name="endTime"]').fill('18:00');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('[data-evo-error]')).toHaveText('The end time must be after the start.');
  await expect(page.locator('input[name="endTime"]')).toHaveAttribute('aria-invalid', 'true');
});

// LGC-123: an event for a group, and an email to the group about it. Text and
// app notifications show as coming soon. The demo men's class is Sam, Eli,
// Pat and Riley, all adults with example.com addresses.
test('an event for the men\'s class, emailed to the class', async ({ page, request }) => {
  const title = `Men's breakfast ${Date.now()}`;
  await page.setViewportSize({
    width: 1280,
    height: 900
  });
  await signIn(page);
  await page.goto('/calendar/edit?view=month&date=2031-04-05');
  await page.locator('[data-day="2031-04-05"] .evo-add').click();
  await page.locator('input[name="title"]').fill(title);
  await page.locator('input[name="startTime"]').fill('07:00');
  await page.locator('input[name="endTime"]').fill('08:30');
  await page.locator('input[name="place"]').fill('Fellowship hall');
  await page.getByLabel('For group').selectOption({ label: 'Men\'s class' });
  // A group's event is for members unless the office says otherwise.
  await expect(page.locator('input[name="publicEvent"][value="no"]')).toBeChecked();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('[data-evo-dialog]')).not.toBeVisible();

  await page.locator('[data-day="2031-04-05"] .evo-chip', { hasText: title }).click();
  await expect(page.locator('.evo-facts')).toContainText('Men\'s class');
  await page.getByRole('button', { name: 'Notify Men\'s class' }).click();
  await expect(page.getByLabel('Email')).toBeChecked();
  await expect(page.getByLabel('Text message (coming soon)')).toBeDisabled();
  await expect(page.getByLabel('App notification (coming soon)')).toBeDisabled();
  await expect(page.locator('.evo-preview')).toContainText('Fellowship hall');
  await noAxeViolations(page);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('[data-evo-message]')).toHaveText('Emailed 4 people in Men\'s class.');

  // The office sees it was sent, and the button now says "Send again".
  await page.locator('[data-day="2031-04-05"] .evo-chip', { hasText: title }).click();
  await expect(page.locator('.evo-facts')).toContainText('4 emailed');
  await page.getByRole('button', { name: 'Notify Men\'s class' }).click();
  await expect(page.getByRole('button', { name: 'Send again' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();

  // Each of the class got it, and no one else.
  await page.goto('/dev/outbox');
  const mails = page.locator('li', { hasText: title });
  await expect(mails).toHaveCount(4);
  for (const email of [ 'sam.sample@example.com', 'eli.example@example.com', 'pat.placeholder@example.com', 'riley.test@example.com' ]) {
    await expect(mails.filter({ hasText: email })).toHaveCount(1);
  }
  await expect(mails.first()).toContainText(`Men's class: ${title}`);
  await expect(mails.first()).toContainText('Fellowship hall');

  // Members only: not on the public calendar.
  const pub = await request.get('/calendar?month=2031-04');
  expect(await pub.text()).not.toContain(title);
  // Only the office can send.
  expect((await request.post('/calendar/edit/notify', { data: { id: 'x' } })).status()).toBeGreaterThanOrEqual(400);
});

// LGC-123: RSVPs. The email carries each person's own link; opening it answers
// nothing (a mail scanner may open it); the organiser's RSVPs tab counts people.
test('RSVPs: the link in the email, the answer page, and the organiser\'s tab', async ({ page, browser, request }) => {
  const title = `Men's supper ${Date.now()}`;
  const chip = () => page.locator('[data-day="2031-04-12"] .evo-chip', { hasText: title });
  await page.setViewportSize({
    width: 1280,
    height: 900
  });
  await signIn(page);
  await page.goto('/calendar/edit?view=month&date=2031-04-12');
  await page.locator('[data-day="2031-04-12"] .evo-add').click();
  await page.locator('input[name="title"]').fill(title);
  await page.locator('input[name="startTime"]').fill('18:00');
  await page.locator('input[name="endTime"]').fill('19:30');
  await page.getByLabel('For group').selectOption({ label: 'Men\'s class' });
  await page.getByLabel('Ask for RSVPs').check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('[data-evo-dialog]')).not.toBeVisible();

  await chip().click();
  await page.getByRole('tab', { name: 'RSVPs' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('No one has been asked yet');
  await page.getByRole('button', { name: 'Notify Men\'s class' }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('[data-evo-message]')).toContainText('Emailed 4 people');

  // Sam's email has his own link.
  await page.goto('/dev/outbox');
  const mail = page.locator('li', { hasText: title }).filter({ hasText: 'sam.sample@example.com' });
  const text = await mail.locator('pre').textContent();
  const link = text.match(/https?:\/\/\S+\/rsvp\/[\w-]+/)[0];
  const rsvpPath = new URL(link).pathname;

  // A stranger (no sign-in) opens it: a form, nothing recorded yet.
  const guest = await browser.newContext();
  const answer = await guest.newPage();
  await answer.goto(rsvpPath);
  await expect(answer.getByRole('heading', { level: 1 })).toHaveText(title);
  const axe = await new AxeBuilder({ page: answer }).withTags(AXE_TAGS).analyze();
  expect(axe.violations).toEqual([]);
  // Yes with no party size is refused, and the form says why.
  await answer.getByLabel('Yes, I\'ll be there').check();
  await answer.getByLabel('How many are coming, including you?').fill('0');
  await answer.getByRole('button', { name: 'Send my answer' }).click();
  await expect(answer.getByRole('alert')).toHaveText('Between 1 and 20.');
  await answer.getByLabel('How many are coming, including you?').fill('3');
  await answer.getByLabel(/Anything the organiser should know/).fill('Bringing a pie');
  await answer.getByRole('button', { name: 'Send my answer' }).click();
  await expect(answer.getByRole('status').first()).toContainText('got you down as coming');
  await guest.close();

  // The organiser sees it.
  await page.goto('/calendar/edit?view=month&date=2031-04-12');
  await chip().click();
  await page.getByRole('tab', { name: 'RSVPs' }).click();
  const panel = page.getByRole('tabpanel');
  await expect(panel).toContainText('3 people coming (1 replies). 0 can\'t come. 3 haven\'t answered.');
  await expect(panel.getByRole('row', { name: /Sam/ })).toContainText('Bringing a pie');
  await noAxeViolations(page);

  // A made-up link is a plain "doesn't work" page.
  const bad = await request.get('/rsvp/not-a-real-token-123456789');
  expect(bad.status()).toBe(404);
});

// LGC-174: sign-up slots. The organiser sets them up in the editor; members
// take them on the same answer page; a full slot takes offers; a "no" asks
// before clearing; the office promotes an offer, enters a paper sign-up and
// prints the sheet.
test('sign-up slots: set up, taken, offered, given up, managed and printed', async ({ page, browser }) => {
  const title = `Men's potluck ${Date.now()}`;
  const chip = () => page.locator('[data-day="2031-04-19"] .evo-chip', { hasText: title });
  await page.setViewportSize({
    width: 1280,
    height: 900
  });
  await signIn(page);
  await page.goto('/calendar/edit?view=month&date=2031-04-19');
  await page.locator('[data-day="2031-04-19"] .evo-add').click();
  await page.locator('input[name="title"]').fill(title);
  await page.locator('input[name="startTime"]').fill('18:00');
  await page.locator('input[name="endTime"]').fill('19:30');
  await page.getByLabel('For group').selectOption({ label: 'Men\'s class' });
  await expect(page.getByLabel('Ask for RSVPs')).not.toBeChecked();
  await page.getByRole('button', { name: 'Add a slot' }).click();
  // Adding a slot asks for RSVPs, and the new row has focus.
  await expect(page.getByLabel('Ask for RSVPs')).toBeChecked();
  await expect(page.locator('input[name="slotName"]').first()).toBeFocused();
  await page.locator('input[name="slotName"]').first().fill('Greeter');
  await page.getByRole('button', { name: 'Add a slot' }).click();
  await page.locator('input[name="slotName"]').nth(1).fill('Desserts');
  await page.locator('input[name="slotCount"]').nth(1).fill('3');
  await noAxeViolations(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('[data-evo-dialog]')).not.toBeVisible();

  await chip().click();
  await page.getByRole('button', { name: 'Notify Men\'s class' }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('[data-evo-message]')).toContainText('Emailed 4 people');
  await page.goto('/dev/outbox');
  const linkFor = async email => {
    const text = await page.locator('li', { hasText: title }).filter({ hasText: email }).first().locator('pre').textContent();
    return new URL(text.match(/https?:\/\/\S+\/rsvp\/[\w-]+/)[0]).pathname;
  };
  const sam = await linkFor('sam.sample@example.com');
  const eli = await linkFor('eli.example@example.com');

  const guest = await browser.newContext();
  const answer = await guest.newPage();
  // Sam takes the one Greeter place without picking yes: that's a yes.
  await answer.goto(sam);
  await expect(answer.getByRole('group', { name: 'Can you help?' })).toContainText('1 of 1 places open.');
  const axe = await new AxeBuilder({ page: answer }).withTags(AXE_TAGS).analyze();
  expect(axe.violations).toEqual([]);
  await answer.getByLabel('Greeter').check();
  await answer.getByRole('button', { name: 'Send my answer' }).click();
  await expect(answer.getByRole('status').first()).toContainText('You\'re down for: Greeter');
  await expect(answer.getByLabel('Greeter')).toBeChecked();

  // Eli finds it full, with Sam's name and nothing else about him, and offers.
  await answer.goto(eli);
  const slots = answer.getByRole('group', { name: 'Can you help?' });
  await expect(slots).toContainText('Full. You can still offer');
  await expect(slots).toContainText('Sam');
  await expect(slots).not.toContainText('@');
  await answer.getByLabel('Greeter').check();
  await answer.getByRole('button', { name: 'Send my answer' }).click();
  await expect(answer.getByRole('status').first()).toContainText('the organiser has your offer');

  // Sam can't come after all: the page names his slot and asks first.
  await answer.goto(sam);
  await answer.getByLabel('No, I can\'t come').check();
  await answer.getByRole('button', { name: 'Send my answer' }).click();
  await expect(answer.getByRole('alert')).toContainText('Saying no takes you out of these slots:');
  await expect(answer.getByRole('alert')).toContainText('Greeter');
  await noAxeViolations(answer);
  await answer.getByRole('button', { name: 'Yes, I can\'t come' }).click();
  await expect(answer.getByRole('status').first()).not.toContainText('down for');
  await guest.close();

  // The organiser: Greeter is open again, Eli's offer is there to promote.
  await page.goto('/calendar/edit?view=month&date=2031-04-19');
  await chip().click();
  await page.getByRole('tab', { name: 'RSVPs' }).click();
  const panel = page.getByRole('tabpanel');
  await expect(panel).toContainText('Greeter: 0 of 1 filled');
  await expect(panel).toContainText('Also offered (it was full):');
  await noAxeViolations(page);
  await panel.getByRole('button', { name: /^Give Eli .* a place$/ }).click();
  await expect(panel).toContainText('Greeter: 1 of 1 filled');

  // A paper sign-up from the foyer sheet.
  const who = panel.getByLabel('Person');
  await expect(who.locator('option', { hasText: 'Riley' })).toHaveCount(1);
  await who.selectOption(await who.locator('option', { hasText: 'Riley' }).getAttribute('value'));
  await panel.getByLabel('Slot', { exact: true }).selectOption({ label: 'Desserts' });
  await panel.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(panel).toContainText('Desserts: 1 of 3 filled');

  // The sheet: names, then a blank line for each open place.
  const sheetHref = await panel.getByRole('link', { name: 'Print the sign-up sheet' }).getAttribute('href');
  await page.goto(sheetHref);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  const desserts = page.locator('.slot-sheet-slot', { hasText: 'Desserts' });
  await expect(desserts.locator('.slot-sheet-line')).toHaveCount(3);
  await expect(desserts.locator('.slot-sheet-line.is-blank')).toHaveCount(2);
  await expect(desserts.locator('.slot-sheet-line').first()).toContainText('Riley');
  await noAxeViolations(page);

  // Sam's confirmation went out, with his link to change it.
  await page.goto('/dev/outbox');
  const confirm = page.locator('li', { hasText: `You're signed up: ${title}` }).filter({ hasText: 'sam.sample@example.com' });
  await expect(confirm).toHaveCount(1);
  await expect(confirm).toContainText('You\'re down for: Greeter');
});
