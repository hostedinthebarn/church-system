// LGC-193: the email list sign-up block, placed on the home page the way an
// editor would (through Apostrophe's own API, signed in as the e2e admin), then
// read by a visitor: the link is the configured address, it opens the hosted
// form in a new tab and says so, and axe finds nothing at three widths.
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const site = require('../sites/la-grange/config.js');

const AXE_TAGS = [ 'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa' ];
const WIDTHS = [ 1280, 640, 320 ];

test.describe.configure({ mode: 'serial' });

async function signInAsAdmin(page) {
  await page.goto('/login');
  await page.locator('input[type="text"], input[name="username"]').first().fill('e2e-admin');
  await page.locator('input[type="password"]').fill(process.env.E2E_ADMIN_PASSWORD || 'e2e-only-password');
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
}

async function setMoreContent(page, items) {
  const home = await page.request.get('/api/v1/@apostrophecms/page/_home?aposMode=published');
  expect(home.ok(), await home.text()).toBeTruthy();
  const homePage = await home.json();
  const id = homePage._id;
  const res = await page.request.patch(`/api/v1/@apostrophecms/page/${id}?aposMode=published`, {
    data: { moreContent: { metaType: 'area', _id: 'e2esignuparea', items } }
  });
  expect(res.ok(), await res.text()).toBeTruthy();
}

test('an editor places the block; visitors get the configured link, and axe is clean', async ({ page, browser, baseURL }) => {
  await signInAsAdmin(page);
  await setMoreContent(page, [ {
    metaType: 'widget',
    type: 'email-signup',
    _id: 'e2esignupwidget'
  } ]);
  try {
    const context = await browser.newContext({ baseURL });
    const visitor = await context.newPage();
    for (const width of WIDTHS) {
      await visitor.setViewportSize({ width, height: 900 });
      await visitor.goto('/');
      const block = visitor.locator('.signup-block');
      await expect(block).toBeVisible();
      const link = block.getByRole('link', { name: /Sign up for the email list/ });
      await expect(link).toHaveAttribute('href', site.mailchimpUrl);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(block).toContainText('(opens in a new tab)');
      const box = await link.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(24);
      const results = await new AxeBuilder({ page: visitor }).withTags(AXE_TAGS).analyze();
      expect(results.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(' | ')}`), `at ${width} px`).toEqual([]);
    }
    await context.close();
  } finally {
    await setMoreContent(page, []);
  }
});
