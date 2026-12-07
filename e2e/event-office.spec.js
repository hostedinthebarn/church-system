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
