// The public home page (LGC-33) in a real browser: sign-in beside the menu
// button on a phone, the menu by keyboard, the live events list and axe at
// phone width, the open menu, 320 px (200% zoom of a 640 px window) and desktop.
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const site = require('../sites/la-grange/config.js');

const AXE_TAGS = [ 'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa' ];
const auth = name => path.join(__dirname, '.auth', `${name}.json`);

async function noAxeViolations(page) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

test.describe('phone, signed out', () => {
  test.use({
    viewport: {
      width: 375,
      height: 800
    }
  });

  // Gary, 2026-12-03 (LGC-115): on a phone Member sign-in is in the menu only;
  // the button beside the menu button is desktop's.
  test('on a phone Member sign-in is in the menu, not beside the menu button', async ({ page }) => {
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Menu' });
    await expect(page.locator('.site-header-actions').getByRole('link', { name: 'Member sign-in' })).toBeHidden();
    await expect(menu).toBeVisible();
    expect((await menu.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('#main-nav')).toBeHidden();
    await menu.click();
    await expect(page.locator('#main-nav').getByRole('link', { name: 'Member sign-in' })).toBeVisible();
  });

  for (const width of [ 320, 390 ]) {
    test(`the header fits at ${width} px: logo and menu button, no horizontal scroll`, async ({ page }) => {
      await page.setViewportSize({
        width,
        height: 800
      });
      await page.goto('/');
      const menu = await page.getByRole('button', { name: 'Menu' }).boundingBox();
      expect(menu.x + menu.width).toBeLessThanOrEqual(width);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  // The pages after Calendar are the office's own menu (site settings, LGC-142); the test site has none
  test('the menu opens and closes by keyboard and lists the links', async ({ page }) => {
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Menu' });
    await menu.focus();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link')).toHaveText([
      'Home', 'Calendar', 'Give', 'Member sign-in'
    ]);
    await noAxeViolations(page);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();
    await expect(menu).toBeFocused();
  });

  test('the home page has the hero, events with their three links, mission and sign-up', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Love God');
    const events = page.locator('[data-upcoming-events]');
    await expect(events.getByRole('heading', { name: 'Upcoming events' })).toBeVisible();
    // The demo data's cancelled Singing night and members-only Elders' meeting stay out.
    await expect(events).not.toContainText('Elders');
    await expect(events).not.toContainText('Singing night');
    await expect(events.getByRole('link', { name: 'See the full calendar' })).toHaveAttribute('href', '/calendar');
    await expect(events.getByRole('link', { name: /Subscribe on your phone/ })).toHaveAttribute('href', /^webcal:.*\/calendar\/public\.ics$/);
    await expect(events.getByRole('link', { name: /Add to Google Calendar/ })).toHaveAttribute('href', /^https:\/\/calendar\.google\.com\/calendar\/r\?cid=webcal/);
    await expect(page.getByRole('link', { name: /Sign up for the email list/ })).toHaveAttribute('href', /^https:\/\/[a-z0-9.-]+\.list-manage\.com\//);
    await expect(page.getByRole('heading', { level: 3 })).not.toHaveCount(0);
    await expect(page.locator('footer')).toContainText('Wednesday Bible class');
  });

  test('the footer has a Quick Links column and no building strip without an upload (LGC-115)', async ({ page }) => {
    await page.goto('/');
    const links = page.locator('footer').getByRole('navigation').or(page.locator('footer ul[aria-labelledby="footer-links-h"]'));
    await expect(page.locator('footer').getByRole('heading', { name: 'Quick Links' })).toBeVisible();
    await expect(links.first().getByRole('link', { name: 'Calendar' })).toHaveAttribute('href', '/calendar');
    await expect(links.first().getByRole('link', { name: 'Member sign-in' })).toHaveAttribute('href', '/sign-in');
    await expect(page.locator('.home-building')).toHaveCount(0);
  });

  test('has no axe violations', async ({ page }) => {
    await page.goto('/');
    await noAxeViolations(page);
  });
});

test('parity with the current site (LGC-100): four quick links, full mission, Be Together band', async ({ page }) => {
  await page.setViewportSize({
    width: 1280,
    height: 900
  });
  await page.goto('/');
  const quick = page.locator('.home-quick a');
  await expect(quick).toHaveText([ /Location & Times/, /iTunes Podcast/, /Calendar/, /Send a message/ ]);
  // The mission paragraph and the quick links are on the first screen.
  for (const loc of [ page.locator('.home-intro'), quick.first() ]) {
    const box = await loc.boundingBox();
    expect(box.y + box.height).toBeLessThan(900);
  }
  // The labels are about 22px like the legacy page's (GEN-422).
  const labelPx = await quick.first().evaluate(
    el => parseFloat(window.getComputedStyle(el).fontSize)
  );
  expect(labelPx).toBeGreaterThanOrEqual(21);
  await expect(page.locator('.home-card')).toHaveCount(4);
  await expect(page.locator('.home-card').nth(3)).toContainText('leave our mark on the places where we live');
  const together = page.locator('.home-together');
  await expect(together.getByRole('heading', { name: 'Be Together, Serve Together' })).toBeVisible();
  await expect(together.locator('li')).toHaveCount(4);
  await expect(together.getByRole('link', { name: 'Contact Us' })).toBeVisible();
  // Desktop: photos on the left in two columns, the words on the right.
  const photos = await together.locator('.home-together-photos').boundingBox();
  const words = await together.locator('.home-together-text').boundingBox();
  expect(photos.x + photos.width).toBeLessThanOrEqual(words.x);
  await noAxeViolations(page);
});

test('follow-us icons: header on wide screens, footer always (LGC-100)', async ({ page }) => {
  await page.setViewportSize({
    width: 1440,
    height: 900
  });
  await page.goto('/');
  await expect(page.locator('.header-social a')).toHaveCount(4);
  await expect(page.locator('.header-social a').first()).toBeVisible();
  await expect(page.locator('footer .footer-social a')).toHaveText([ /Facebook/, /Instagram/, /YouTube/, /Apple Podcasts/ ]);
  await expect(page.locator('footer .footer-social').getByRole('link', { name: /Facebook/ })).toHaveAttribute('href', site.social.facebook);
  const give = await page.locator('#main-nav .nav-give a').boundingBox();
  const signIn = await page.locator('.site-header-actions .church-signin').boundingBox();
  expect(Math.abs((give.y + give.height / 2) - (signIn.y + signIn.height / 2))).toBeLessThan(12);
  await noAxeViolations(page);
  await page.setViewportSize({
    width: 390,
    height: 800
  });
  await expect(page.locator('.header-social')).toBeHidden();
  await expect(page.locator('footer .footer-social a').first()).toBeVisible();
});

test('other public pages end with the site footer, links from settings (LGC-194)', async ({ page }) => {
  await page.goto('/calendar');
  const footer = page.getByRole('contentinfo');
  await expect(footer.locator('.footer-social a')).toHaveText([ /Facebook/, /Instagram/, /YouTube/, /Apple Podcasts/ ]);
  await expect(footer.getByRole('link', { name: /Apple Podcasts/ })).toHaveAttribute('href', site.podcastUrl);
  await expect(footer.getByRole('link', { name: 'Give' })).toHaveAttribute('href', site.giveUrl);
  await expect(footer.getByRole('link', { name: site.contact.email })).toBeVisible();
  await noAxeViolations(page);
});

test('the floating header slides away on scroll and returns at the top (LGC-100)', async ({ page }) => {
  await page.setViewportSize({
    width: 1280,
    height: 700
  });
  await page.goto('/');
  const header = page.locator('.site-header.is-overlay');
  await expect(header).toHaveClass(/js-float/);
  await expect(header).not.toHaveClass(/is-hidden/);
  await page.mouse.wheel(0, 900);
  await expect(header).toHaveClass(/is-hidden/);
  // Scrolling back up leaves it hidden until the very top.
  await page.mouse.wheel(0, -300);
  await expect(header).toHaveClass(/is-hidden/);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(header).not.toHaveClass(/is-hidden/);
  // Keyboard focus inside it brings it back.
  await page.evaluate(() => window.scrollTo(0, 900));
  await expect(header).toHaveClass(/is-hidden/);
  await header.getByRole('link', { name: 'Calendar' }).focus();
  await expect(header).not.toHaveClass(/is-hidden/);
});

test('the option 1 look: wave and icons are decoration, Latest Message has its art panel (LGC-83)', async ({ page }) => {
  await page.setViewportSize({
    width: 1280,
    height: 900
  });
  await page.goto('/');
  await expect(page.locator('.home-wave')).toHaveAttribute('aria-hidden', 'true');
  const icons = page.locator('.home-quick svg');
  expect(await icons.count()).toBeGreaterThanOrEqual(2);
  for (const icon of await icons.all()) {
    await expect(icon).toHaveAttribute('aria-hidden', 'true');
  }
  // A picture if one is uploaded, otherwise the verse on the beige panel.
  await expect(page.locator('.home-latest-art img, .home-latest-art .home-quote')).toHaveCount(1);
  // Desktop: one header row, the menu's own sign-in hidden
  // because the sign-in button sits beside it.
  const give = page.locator('#main-nav .nav-give a');
  const signIn = page.locator('.site-header-actions .church-signin');
  await expect(give).toBeVisible();
  await expect(page.locator('#main-nav .nav-signin')).toBeHidden();
  const a = await give.boundingBox();
  const b = await signIn.boundingBox();
  expect(Math.abs((a.y + a.height / 2) - (b.y + b.height / 2))).toBeLessThan(12);
  await noAxeViolations(page);
});

test.describe('320 px (200% zoom)', () => {
  test.use({
    viewport: {
      width: 320,
      height: 640
    }
  });
  test('no horizontal scroll and no axe violations', async ({ page }) => {
    await page.goto('/');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await noAxeViolations(page);
  });
});

test.describe('desktop', () => {
  test.use({
    viewport: {
      width: 1280,
      height: 900
    }
  });
  test('the menu is open as a row and there is no menu button; no axe violations', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Menu' })).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await noAxeViolations(page);
  });
  test('/calendar and /members: calendar is public, members asks for sign-in', async ({ page }) => {
    const calendar = await page.goto('/calendar');
    expect(calendar.status()).toBe(200);
    expect(calendar.headers()['x-robots-tag']).toContain('noindex');
    await page.goto('/members');
    await expect(page).toHaveURL(/\/sign-in/);
  });
  test('robots.txt disallows everything', async ({ request }) => {
    const res = await request.get('/robots.txt');
    expect(await res.text()).toContain('Disallow: /');
  });
});

test.describe('signed in', () => {
  test.use({
    storageState: auth('member'),
    viewport: {
      width: 375,
      height: 800
    }
  });
  test('the header has Sign out beside the menu button', async ({ page }) => {
    await page.goto('/');
    const signOut = page.locator('.site-header-actions').getByRole('button', { name: 'Sign out' });
    const menu = page.getByRole('button', { name: 'Menu' });
    await expect(signOut).toBeVisible();
    const a = await signOut.boundingBox();
    const b = await menu.boundingBox();
    expect(Math.abs(a.y - b.y)).toBeLessThan(a.height);
    await expect(page.getByRole('link', { name: 'Member sign-in' })).toHaveCount(0);
    await noAxeViolations(page);
  });
});

test.describe('the office at desktop width', () => {
  test.use({
    storageState: auth('office'),
    viewport: {
      width: 1280,
      height: 800
    }
  });
  test('the toolbar is two rows: the members pages, then the office', async ({ page }) => {
    await page.goto('/members/directory');
    const rows = page.locator('.member-toolbar .member-toolbar-inner');
    await expect(rows).toHaveCount(2);
    for (const row of await rows.all()) {
      const tops = await row.locator('li a').evaluateAll(links => [ ...new Set(links.map(l => Math.round(l.getBoundingClientRect().top))) ]);
      expect(tops.length, 'each toolbar row fits on one line').toBe(1);
    }
    await expect(page.locator('.site-header-actions .header-who')).toContainText('Casey');
    await noAxeViolations(page);
  });
});

// Inner pages wear the home page's header as a solid band ending in its wave,
// full width, so the menu stays on one line on a desktop.
test('an inner page has the full-width band header with the menu on one line', async ({ page }) => {
  for (const width of [ 1100, 1440 ]) {
    await page.setViewportSize({
      width,
      height: 900
    });
    await page.goto('/calendar');
    const header = page.locator('.site-header');
    await expect(header).toHaveClass(/is-band/);
    await expect(header).not.toHaveClass(/is-overlay/);
    await expect(page.locator('.page-wave')).toHaveAttribute('aria-hidden', 'true');
    const box = await header.boundingBox();
    expect(box.width).toBe(width);
    const links = page.locator('#main-nav > ul > li > a:visible');
    const tops = new Set();
    for (const link of await links.all()) {
      const b = await link.boundingBox();
      tops.add(Math.round(b.y));
    }
    expect(tops.size).toBe(1);
  }
  await noAxeViolations(page);
});

test.describe('signed in as the office', () => {
  test.use({ storageState: auth('office') });

  // LGC-117: the floating header covered the members' toolbar on the home page.
  test('the members\' toolbar is visible and clickable on the home page', async ({ page }) => {
    await page.setViewportSize({
      width: 1280,
      height: 900
    });
    await page.goto('/');
    await expect(page.locator('.site-header')).not.toHaveClass(/is-overlay/);
    const link = page.locator('.member-toolbar').getByRole('link', { name: 'This week\'s bulletin' });
    await expect(link).toBeVisible();
    const b = await link.boundingBox();
    const hit = await page.evaluate(([ x, y ]) => document.elementFromPoint(x, y)?.closest('a')?.textContent?.trim(), [ b.x + b.width / 2, b.y + b.height / 2 ]);
    expect(hit).toBe('This week\'s bulletin');
  });
});

test('the old Events page goes to the calendar (LGC-141)', async ({ page }) => {
  await page.goto('/events');
  await expect(page).toHaveURL(/\/calendar$/);
});
