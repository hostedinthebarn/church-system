// A member's private calendar link (LGC-110: "Make my private link" gave a 404 on live).
const { test, expect } = require('@playwright/test');

const EMAIL = 'sam.sample@example.com';

test('a signed-in member makes a private calendar link and it serves their calendar', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(EMAIL);
  await page.getByRole('button', { name: 'Send me a link' }).click();
  const outbox = await context.newPage();
  await outbox.goto('/dev/outbox');
  const text = await outbox.locator('li', { hasText: EMAIL }).first().locator('pre').innerText();
  await outbox.close();
  await page.goto(/https?:\/\/\S+/.exec(text)[0]);
  await page.waitForURL(url => url.pathname === '/');

  await page.goto('/calendar/subscribe');
  const make = page.getByRole('button', { name: /Make my private link|Make a new link/ });
  const [ response ] = await Promise.all([ page.waitForResponse(r => r.request().method() === 'POST'), make.click() ]);
  expect(response.status()).toBe(200);
  const link = await page.locator('input[readonly]').last().inputValue();
  const feed = await context.request.get(new URL(link).pathname);
  expect(feed.status()).toBe(200);
  expect(await feed.text()).toContain('BEGIN:VCALENDAR');

  // Reloading the page that showed the link (or the phone reloading the tab
  // after the Calendar app) asks for /calendar/subscribe/new by GET: it must
  // land back on the subscribe page, not a 404.
  await page.goto(page.url());
  await expect(page).toHaveURL(/\/calendar\/subscribe$/);
  await expect(page.getByRole('button', { name: 'Make a new link' })).toBeVisible();
  const off = await context.request.get('/calendar/subscribe/off', { maxRedirects: 0 });
  expect(off.status()).toBe(302);
  await context.close();
});
