// "Fill the bulletin box" from a published blog post (LGC-228), in a real
// browser as the office would use it: the button is in the post's menu in the
// Blog posts manager, only a published post fills the box, and the box shows
// as unconfirmed on the bulletin's edit screen.
const { test, expect } = require('@playwright/test');

const PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-only-password';
// Far from today, so no other spec's week is touched, and different on every
// run, so a database kept from an earlier run (a reused dev server) can't leave
// text in the week. The post's date is a Monday; its Sunday is the next day's
// week after it (2031-03-02 is a Sunday).
const RUN = Date.now().toString(36);
const day = n => new Date(Date.UTC(2031, 2, 2 + n)).toISOString().slice(0, 10);
const FIRST = Math.floor(Date.now() / 1000) % 2000 * 14;
const POST_DATE = day(FIRST + 1);
const WEEK = day(FIRST + 7);
const DRAFT_DATE = day(FIRST + 8);
const DRAFT_WEEK = day(FIRST + 14);
const POST_TITLE = `E2E weekly update ${RUN}`;
const DRAFT_TITLE = `E2E unpublished draft ${RUN}`;
const SUMMARY = 'Made-up weekly update for the e2e test.';
const DRAFT_SUMMARY = 'Made-up draft that must never reach the bulletin.';

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

async function signIn(page) {
  await page.goto('/login');
  await page.locator('input[name="username"], input[type="text"]').first().fill('e2e-admin');
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
}

// Apostrophe wants its CSRF cookie echoed in a header on every write.
async function csrf(page) {
  const cookies = await page.context().cookies();
  const c = cookies.find(x => x.name.endsWith('.csrf'));
  return { 'x-xsrf-token': c ? c.value : '' };
}

async function api(page, method, url, data) {
  const response = await page.request[method](url, {
    headers: await csrf(page),
    ...(data ? { data } : {})
  });
  expect(response.ok(), `${method} ${url}: ${await response.text()}`).toBeTruthy();
  return response.json();
}

test('the button is in the menu of a published post, and a click fills the right box, flagged', async ({ page }) => {
  await signIn(page);
  const home = await (await page.request.get('/api/v1/@apostrophecms/page?flat=0')).json();
  // The blog page may be there from an earlier run: the second try is refused.
  await page.request.post('/api/v1/@apostrophecms/page', {
    headers: await csrf(page),
    data: {
      _targetId: home._id || home.results[0]._id,
      _position: 'lastChild',
      type: 'blog-page',
      title: 'E2E blog',
      slug: '/e2e-blog',
      visibility: 'public'
    }
  });
  // Made as drafts, as the editor makes them: a post POSTed in published mode
  // would be published at once.
  const published = await api(page, 'post', '/api/v1/blog-post?aposMode=draft', {
    title: POST_TITLE,
    publishedOn: POST_DATE,
    summary: SUMMARY,
    visibility: 'public'
  });
  await api(page, 'post', `/api/v1/blog-post/${published._id}/publish`, {});
  await api(page, 'post', '/api/v1/blog-post?aposMode=draft', {
    title: DRAFT_TITLE,
    publishedOn: DRAFT_DATE,
    summary: DRAFT_SUMMARY,
    visibility: 'public'
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Blog posts' }).first().click();
  await expect(page.getByRole('heading', { name: 'Manage Blog posts' })).toBeVisible();
  const rowMenu = title => page.locator('tr', { hasText: title }).getByRole('button', { name: 'More Options' });

  // A post that was never published has no button.
  await rowMenu(DRAFT_TITLE).click();
  await expect(page.getByText('Duplicate').first()).toBeVisible();
  await expect(page.getByText('Fill the bulletin box')).toHaveCount(0);
  // Closes the menu; Escape would close the whole manager.
  await rowMenu(DRAFT_TITLE).click();
  await expect(page.getByRole('menu')).toHaveCount(0);

  await rowMenu(POST_TITLE).click();
  await page.getByText('Fill the bulletin box').click();
  await expect(page.getByText('Added to the bulletin for Sunday')).toBeVisible();
  await page.getByRole('button', { name: 'Open the bulletin' }).click();
  await page.waitForURL(new RegExp(`/bulletin/${WEEK}/edit$`));
  const box = page.locator('#hand-announcements');
  await expect(box).toHaveValue(new RegExp(`^${SUMMARY}\\nhttp://localhost:\\d+/e2e-blog/e2e-weekly-update-${RUN}$`));
  await expect(page.locator('[data-drafted="announcements"]')).toContainText('not yet checked by a person');
  for (const id of [ 'prayerRequests', 'devotional', 'figures' ]) {
    await expect(page.locator(`#hand-${id}`)).toHaveValue('');
  }
  await expect(page.locator('[data-bulletin-status]')).toHaveText('Draft');
});

test('the server refuses a post that was never published and writes nothing', async ({ page }) => {
  await signIn(page);
  const drafts = await (await page.request.get('/api/v1/blog-post?aposMode=draft')).json();
  const draft = drafts.results.find(post => post.title === DRAFT_TITLE);
  const refused = await page.request.post(`/bulletin/from-post/${encodeURIComponent(draft._id)}`, {
    headers: await csrf(page),
    data: {}
  });
  expect(refused.status()).toBe(400);
  expect((await refused.json()).message).toContain('Publish the post first');
  // Neither week the drafts could land in has anything.
  await page.goto(`/bulletin/${DRAFT_WEEK}/edit`);
  await expect(page.locator('#hand-announcements')).toHaveValue('');
  await expect(page.locator('[data-drafted]')).toHaveCount(0);
});

test('the route is for the office alone', async ({ request }) => {
  const response = await request.post('/bulletin/from-post/anything', { data: {} });
  expect([ 403, 404 ]).toContain(response.status());
});
