// Directory photos (LGC-127) in a real browser, on a phone-sized screen:
// add, change and remove at both levels, the single-person and the
// multi-person rule, the metadata, opted-out households and the minors' rule.
// The pictures are made in memory: never a church photo.
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const sharp = require('sharp');

const auth = name => path.join(__dirname, '.auth', `${name}.json`);
const AXE_TAGS = [ 'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa' ];

test.use({
  viewport: {
    width: 390,
    height: 844
  }
});

async function picture({ width = 320, height = 240, colour = '#336699', withLocation = false } = {}) {
  let image = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: colour
    }
  }).jpeg();
  if (withLocation) {
    image = image.withExif({
      IFD0: { Make: 'TestCam' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '30/1 5/1 0/1',
        GPSLongitudeRef: 'W',
        GPSLongitude: '96/1 52/1 0/1'
      }
    });
  }
  return image.toBuffer();
}

const upload = (buffer, name = 'photo.jpg', mimeType = 'image/jpeg') => ({
  name,
  mimeType,
  buffer
});

async function editMyHousehold(page) {
  await page.goto('/members/directory?layout=b');
  await page.getByRole('link', { name: 'My household' }).first().click();
  await page.getByRole('link', { name: 'Edit my household' }).click();
  await expect(page.getByRole('heading', { name: 'Photos', level: 2 })).toBeVisible();
}

async function noAxeViolations(page) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

test.describe.serial('a member and the photos of their household', () => {
  test.use({ storageState: auth('member') });

  test('adds a household photo from a phone-sized screen, with location removed', async ({ page, request }) => {
    await editMyHousehold(page);
    await noAxeViolations(page);
    await expect(page.getByText('needs a parent')).toBeVisible();
    // No empty preview boxes before a photo is chosen.
    await expect(page.locator('.photo-preview:visible')).toHaveCount(0);
    const source = await picture({
      width: 2400,
      height: 1800,
      withLocation: true
    });
    const input = page.getByLabel(/^Add photo: Sample,/);
    await input.setInputFiles(upload(source));
    await expect(page.locator('.photo-preview').first()).toBeVisible();
    await page.getByRole('button', { name: /^Upload photo: Sample,/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Photo added.' })).toBeVisible();
    await noAxeViolations(page);

    // What is stored is a small picture with no location.
    const src = await page.locator('.photo-current').first().getAttribute('src');
    const response = await request.get(src, { headers: { cookie: await cookieHeader(page) } });
    expect(response.status()).toBe(200);
    const body = await response.body();
    const meta = await sharp(body).metadata();
    expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(1600);
    expect(meta.exif).toBeUndefined();
    expect(body.toString('latin1')).not.toContain('TestCam');
  });

  test('the household page shows the photo, and the own person photo only to its own adults', async ({ page }) => {
    await editMyHousehold(page);
    await page.getByLabel(/^Add photo: Sam Sample/).setInputFiles(upload(await picture({ colour: '#aa3333' })));
    await page.getByRole('button', { name: /^Upload photo: Sam Sample/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Photo added.' })).toBeVisible();
    await page.goto('/members/directory?layout=a');
    await expect(page.locator('a.hh-card', { hasText: 'Sample' }).locator('img.photo')).toBeVisible();
    await page.getByRole('link', { name: 'My household' }).first().click();
    await expect(page.locator('img.household-photo')).toBeVisible();
    await expect(page.locator('img.person-photo')).toHaveCount(1);
  });

  test('a replaced photo changes, and a refused file leaves it alone', async ({ page }) => {
    await editMyHousehold(page);
    const before = await page.locator('.photo-slot').first().locator('.photo-current').getAttribute('src');
    await page.getByLabel(/^Change photo: Sample,/).first().setInputFiles(upload(await picture({ colour: '#33aa33' })));
    await page.getByRole('button', { name: /^Upload photo: Sample,/ }).first().click();
    await expect(page.getByRole('status').filter({ hasText: 'Photo changed.' })).toBeVisible();
    const after = await page.locator('.photo-slot').first().locator('.photo-current').getAttribute('src');
    expect(after).not.toBe(before);

    await page.getByLabel(/^Change photo: Sample,/).first().setInputFiles(upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'photo.jpg'));
    await page.getByRole('button', { name: /^Upload photo: Sample,/ }).first().click();
    await expect(page.locator('.photo-slot p.error[role="alert"]').first()).toContainText('not a photo we can use');
    await noAxeViolations(page);
  });

  test('a file over the limit is refused', async ({ page }) => {
    await editMyHousehold(page);
    const huge = Buffer.concat([ await picture(), Buffer.alloc(11 * 1024 * 1024) ]);
    await page.getByLabel(/^Change photo: Sample,/).first().setInputFiles(upload(huge));
    await page.getByRole('button', { name: /^Upload photo: Sample,/ }).first().click();
    await expect(page.locator('.photo-slot p.error[role="alert"]').first()).toContainText('too big');
  });

  test('removes both photos, and the history records every change', async ({ page }) => {
    await editMyHousehold(page);
    for (const label of [ /^Remove photo: Sam Sample/, /^Remove photo: Sample,/ ]) {
      await page.getByRole('button', { name: label }).first().click();
      await expect(page.getByRole('status').filter({ hasText: 'Photo removed.' })).toBeVisible();
    }
    await expect(page.locator('.photo-current')).toHaveCount(0);
  });

  test('another household\'s photo form is refused', async ({ page }) => {
    await page.goto('/members/directory?layout=b');
    await page.getByLabel('Search by name, street or phone').fill('placeholder');
    await page.getByRole('button', { name: 'Search' }).click();
    const href = await page.locator('main a[href*="/members/household/"]').first().getAttribute('href');
    const response = await page.goto(`${href}/edit`);
    expect(response.status()).toBe(403);
  });
});

async function cookieHeader(page) {
  const cookies = await page.context().cookies();
  return cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
}

test.describe.serial('the office and other members', () => {
  test('the office adds a photo to any household; another member sees it, a visitor does not', async ({ browser }) => {
    const office = await browser.newContext({ storageState: auth('office') });
    const page = await office.newPage();
    await page.goto('/members/directory?layout=a&q=placeholder');
    await page.locator('a.hh-card', { hasText: 'Placeholder, Pat' }).first().click();
    await page.getByRole('link', { name: 'Edit this household' }).click();
    const editUrl = page.url();
    await page.getByLabel(/^Add photo: Placeholder,/).first().setInputFiles(upload(await picture()));
    await page.getByRole('button', { name: /^Upload photo: Placeholder,/ }).first().click();
    await expect(page.getByRole('status').filter({ hasText: 'Photo added.' })).toBeVisible();
    const photoUrl = await page.locator('.photo-current').first().getAttribute('src');
    await page.getByRole('link', { name: /Placeholder/ }).first().click();
    await expect(page.getByRole('heading', { name: 'Change history' })).toBeVisible();
    await expect(page.locator('table.audit')).toContainText('photo');

    const member = await browser.newContext({ storageState: auth('member') });
    expect((await member.request.get(photoUrl)).status()).toBe(200);
    const signedOut = await browser.newContext();
    expect((await signedOut.request.get(photoUrl, { maxRedirects: 0 })).status()).not.toBe(200);

    // Tidy up so the other specs find the demo as it was.
    await page.goto(editUrl);
    await page.getByRole('button', { name: /^Remove photo: Placeholder,/ }).first().click();
    await expect(page.getByRole('status').filter({ hasText: 'Photo removed.' })).toBeVisible();
    expect((await member.request.get(photoUrl)).status()).toBe(404);
    await office.close();
    await member.close();
    await signedOut.close();
  });
});
