// LGC-218: the blog index and a post in a real browser. An admin makes a Blog
// page and two posts; visitors see them newest first with the post's own search
// description, the header menu is the office's menu, and axe is clean at three
// widths. No picture: the posts carry text only.
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

const PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-only-password';
const AXE_TAGS = [ 'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa' ];
const DESCRIPTION = 'An e2e sentence for search results.';
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

async function csrf(page) {
  const cookies = await page.context().cookies();
  const c = cookies.find(x => x.name.endsWith('.csrf'));
  return { 'x-xsrf-token': c ? c.value : '' };
}

async function signIn(page) {
  await page.goto('/login');
  await page.locator('input[name="username"], input[type="text"]').first().fill('e2e-admin');
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
}

test('the blog index and a post show, with the menu, the description and no axe violations', async ({ page }) => {
  await signIn(page);
  await page.goto('/');
  const headers = await csrf(page);
  const home = await (await page.request.get('/api/v1/@apostrophecms/page?flat=0')).json();
  const homeId = home._id || (home.results && home.results[0]._id);
  const made = await page.request.post('/api/v1/@apostrophecms/page', {
    headers,
    data: {
      _targetId: homeId,
      _position: 'lastChild',
      type: 'blog-page',
      title: 'E2E blog',
      slug: '/e2e-blog',
      visibility: 'public'
    }
  });
  expect(made.ok(), await made.text()).toBeTruthy();
  for (const [ title, publishedAt, extra ] of [
    [ 'E2E older post', '2026-01-05', {} ],
    [ 'E2E newer post', '2026-03-09', { metaDescription: DESCRIPTION } ]
  ]) {
    const res = await page.request.post('/api/v1/blog', {
      headers,
      data: {
        title,
        publishedAt,
        visibility: 'public',
        ...extra
      }
    });
    expect(res.ok(), await res.text()).toBeTruthy();
  }

  const pub = await page.context().browser().newContext({ baseURL: page.url().split('/').slice(0, 3).join('/') });
  const visitor = await pub.newPage();
  for (const width of [ 1280, 640, 320 ]) {
    await visitor.setViewportSize({
      width,
      height: 900
    });
    for (const url of [ '/e2e-blog', '/e2e-blog/e2e-newer-post' ]) {
      const res = await visitor.goto(url);
      expect(res.status(), url).toBe(200);
      const results = await new AxeBuilder({ page: visitor }).withTags(AXE_TAGS).analyze();
      expect(results.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(' | ')}`), `axe ${url} at ${width}`).toEqual([]);
      const sideways = await visitor.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(sideways, `sideways scroll ${url} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
  await visitor.setViewportSize({
    width: 1280,
    height: 900
  });
  await visitor.goto('/e2e-blog');
  const titles = await visitor.locator('.blog-card h2').allTextContents();
  expect(titles.map(t => t.trim())).toEqual([ 'E2E newer post', 'E2E older post' ]);
  await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  await visitor.goto('/e2e-blog/e2e-newer-post');
  await expect(visitor.locator('meta[name="description"]')).toHaveAttribute('content', DESCRIPTION);
  // The header menu is the seeded one.
  await expect(visitor.locator('#main-nav').getByRole('link', { name: 'Calendar' })).toBeVisible();
  await pub.close();
});
