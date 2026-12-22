const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

const AXE_TAGS = [ 'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa' ];
const PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-only-password';
// A month nobody else uses, so a repeat run on the same database starts clean.
const MONTH = `${3000 + Math.floor(Math.random() * 6000)}-0${1 + Math.floor(Math.random() * 9)}`;

test.describe.configure({ mode: 'serial' });

async function signIn(page) {
  await page.goto('/login');
  await page.locator('input[type="text"], input[name="username"]').first().fill('e2e-admin');
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
}

test('the roster and away screens are closed to visitors', async ({ request }) => {
  for (const url of [ '/roster', `/roster/${MONTH}`, `/roster/${MONTH}/print`, '/away' ]) {
    expect((await request.get(url)).status(), url).toBe(404);
  }
  for (const url of [ `/roster/${MONTH}/save`, `/roster/${MONTH}/publish`, `/roster/${MONTH}/swap`, '/away/add' ]) {
    expect((await request.post(url, { data: {} })).status(), url).toBeGreaterThanOrEqual(400);
  }
});

test('the office sees the suggested month with warnings, saves it and publishes it', async ({ page }) => {
  await signIn(page);
  await page.goto('/roster');
  await expect(page.getByRole('heading', { name: 'Servers roster' })).toBeVisible();

  expect((await page.goto('/roster/not-a-month')).status()).toBe(404);

  await page.goto(`/roster/${MONTH}`);
  await expect(page.locator('[data-roster-state]')).toContainText('not saved yet');
  // Seven roles with empty serving groups: every slot is unfilled and says so.
  // A long list folds under its count; the dates read as words.
  const fold = page.locator('.notice-box summary');
  await expect(fold).toContainText('to check before publishing');
  await fold.click();
  await expect(page.locator('[data-warning="empty"]').first()).toBeVisible();
  await expect(page.locator('[data-roster-warnings]')).not.toContainText(/\d{4}-\d{2}/);
  await expect(page.getByLabel(/Slot 1/).first()).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(axe.violations).toEqual([]);

  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.locator('[data-roster-state]')).toContainText('Draft');

  await page.getByRole('button', { name: 'Publish and email' }).click();
  await expect(page.locator('[data-roster-state]')).toContainText('Published');
  await expect(page.locator('[data-roster-notice]')).toContainText('Email:');
  await expect(page.getByRole('button', { name: /Save swaps/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish and email' })).toHaveCount(0);
});

test('the printable list is plain and accessible', async ({ page }) => {
  await signIn(page);
  await page.goto(`/roster/${MONTH}/print`);
  // The month reads as a month ("December 2026"), in the page's locale.
  const monthName = new Date(`${MONTH}-01T12:00:00Z`).toLocaleDateString('en', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  });
  await expect(page.getByRole('heading', { name: `Servers for ${monthName}` })).toBeVisible();
  await expect(page.getByRole('table').first()).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(axe.violations).toEqual([]);
  // The site footer (LGC-194) shows on screen but never on the printed roster.
  await expect(page.locator('footer.site-footer')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('footer.site-footer')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  // The way back uses the month's YYYY-MM, not its display name (it 404'd).
  await expect(page.getByRole('link', { name: 'Back to the rosters' })).toHaveAttribute('href', new RegExp(`/roster/${MONTH}$`));
  await page.getByRole('link', { name: 'Back to the rosters' }).click();
  await expect(page).toHaveURL(new RegExp(`/roster/${MONTH}$`));
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('the office can open the away-dates screen and pick a household', async ({ page }) => {
  await signIn(page);
  await page.goto('/away');
  await expect(page.getByRole('heading', { name: 'Away dates' })).toBeVisible();
  await expect(page.getByText('Choose a household.')).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(axe.violations).toEqual([]);
});

test('the roster list is one card per month with one action each', async ({ page }) => {
  await signIn(page);
  await page.goto('/roster');
  const cards = page.locator('.month-card');
  expect(await cards.count()).toBeGreaterThan(2);
  for (const card of await cards.all()) {
    await expect(card.getByRole('link', { name: /^(Build it|Continue|View) / })).toHaveCount(1);
    await expect(card.locator('.chip').first()).toHaveText(/Published|Draft|Not started/);
  }
  // A due month says so in words, not only by its border.
  const due = page.locator('.month-card.due');
  if (await due.count()) {
    await expect(due.first()).toContainText('Due now');
  }
});

// The Lord's Supper prayer rule (LGC-175). The demo seed leaves the coming month
// with a Sunday short of prayer-leaders and a pair that can't be kept.
function nextMonth() {
  const [ year, month ] = require('../lib/rules.js').todayIso().slice(0, 7).split('-').map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}

test.describe('prayer rule', () => {
  const seedTable = arg => {
    const result = require('node:child_process').spawnSync('node', [ require('node:path').join(__dirname, 'seed-table.js'), arg ], { timeout: 60_000 });
    if (result.status !== 0) {
      throw new Error(`seed-table failed: ${result.stderr}`);
    }
  };
  // The demo-reset spec wipes the people and groups, so this spec makes its own, and
  // puts the roles back afterwards: a role with the rule set and nobody marked as
  // leading prayer fails it every Sunday.
  test.beforeAll(() => seedTable(nextMonth()));
  test.afterAll(() => seedTable('--clean'));

  test('the coordinator sees the prayer-rule warnings, and a publish is refused until a reason is given', async ({ page }) => {
    const month = nextMonth();
    await signIn(page);
    await page.goto(`/roster/${month}`);
    await page.locator('.notice-box summary').click();
    await expect(page.locator('[data-warning="prayer-short"]')).toBeVisible();
    await expect(page.locator('[data-warning="together"]')).toBeVisible();
    // Words, not only colour: each warning carries a "Check" label.
    await expect(page.locator('[data-warning="prayer-short"] .chip')).toHaveText('Check');
    await expect(page.locator('[data-roster-fillins]')).toBeVisible();
    await expect(page.locator('[data-roster-sets]')).toContainText('Serve together');
    await expect(page.locator('select option', { hasText: '(leads prayer)' }).first()).toBeAttached();
    let axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(axe.violations).toEqual([]);

    // Refused, in plain words, with what was on screen kept.
    await page.getByRole('button', { name: 'Publish and email' }).click();
    const refusal = page.locator('[data-roster-refusal]');
    await expect(refusal).toBeVisible();
    await expect(refusal).toContainText('prayer');
    await expect(page.getByRole('button', { name: 'Publish anyway' })).toBeVisible();
    axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(axe.violations).toEqual([]);

    // Going ahead needs a reason.
    await page.getByLabel('Reason for going ahead anyway').fill('   ');
    await page.getByRole('button', { name: 'Publish anyway' }).click();
    await expect(page.locator('#override-error')).toContainText('Write the reason');
    await expect(page.locator('[data-roster-state]')).not.toContainText('Published');
    axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(axe.violations).toEqual([]);
  });

  test('the printed list never shows who leads prayer or the serve-together pairs', async ({ page }) => {
    await signIn(page);
    await page.goto(`/roster/${nextMonth()}/print`);
    const text = (await page.locator('main').innerText()).toLowerCase();
    for (const secret of [ 'leads prayer', 'together', 'demo pair', 'prayer-leader' ]) {
      expect(text, secret).not.toContain(secret);
    }
  });
});
