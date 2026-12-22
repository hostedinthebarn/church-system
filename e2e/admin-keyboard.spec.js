// LGC-57 / ADR-0002: the keyboard-only pass on the Apostrophe admin. A failure
// here is a reversal trigger for the platform choice (WordPress is the
// fallback), so it is reported to Gary, not worked around. Keyboard only: no
// mouse click anywhere after the sign-in page loads.
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

const PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-only-password';
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

// What the focused element looks like to a sighted keyboard user.
function focusInfo(page) {
  return page.evaluate(async () => {
    const el = document.activeElement;
    if (!el || el === document.body) {
      return null;
    }
    const style = window.getComputedStyle(el);
    const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
    const shadow = style.boxShadow && style.boxShadow !== 'none';
    const visibleRing = outline || Boolean(shadow);
    // LGC-199: `visibleRing` is loose: a transparent, zero-size shadow
    // ('rgba(0, 0, 0, 0) 0px 0px 0px 0px', what a field computes while
    // Apostrophe's `transition: all 0.1s` fades it) counts, and whether the
    // sample lands before, in or after the fade varied from run to run.
    // `paintedRing` waits for the fade to end, then counts only an outline or a
    // shadow that is really drawn (visible colour, some extent).
    await Promise.all(el.getAnimations().map(a => a.finished.catch(() => {})));
    const settled = window.getComputedStyle(el);
    const paintedOutline = settled.outlineStyle !== 'none' && parseFloat(settled.outlineWidth) > 0;
    const layers = settled.boxShadow === 'none' ? [] : settled.boxShadow.split(/,(?![^(]*\))/);
    const paintedShadow = layers.some(layer => {
      const colour = layer.match(/rgba?\([^)]*\)/);
      const parts = colour ? colour[0].replace(/[^\d.,]/g, '').split(',') : [];
      const alpha = parts.length === 4 ? parseFloat(parts[3]) : 1;
      const lengths = (layer.replace(/rgba?\([^)]*\)/, '').match(/-?[\d.]+px/g) || []).map(parseFloat);
      return alpha > 0.1 && lengths.some(n => n !== 0);
    });
    const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.id || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const box = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type') || '',
      label,
      visibleRing,
      paintedRing: paintedOutline || paintedShadow,
      inModal: Boolean(el.closest('[role="dialog"]')),
      size: `${Math.round(box.width)}x${Math.round(box.height)}`
    };
  });
}

async function signIn(page) {
  await page.goto('/login');
  const user = page.locator('input[name="username"], input[type="text"]').first();
  await user.focus();
  await page.keyboard.type('e2e-admin');
  await page.keyboard.press('Tab');
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
}

test('sign in by keyboard, and the admin bar is reachable in order with a visible focus ring', async ({ page }) => {
  await signIn(page);
  await page.goto('/');
  const bar = page.locator('.apos-admin-bar');
  await expect(bar).toBeVisible();
  const seen = [];
  const noRing = [];
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    const info = await focusInfo(page);
    if (info) {
      seen.push(`${info.tag}:${info.label}`);
      if (!info.visibleRing) {
        noRing.push(`${info.tag}:${info.label}`);
      }
    }
  }
  console.log('Tab order from the top of the home page:', seen.join(' > '));
  expect(seen.length).toBeGreaterThan(5);
  expect(noRing, 'focused controls with no visible focus ring').toEqual([]);
});

test('the Events manager opens by keyboard, traps focus, and Escape gives focus back', async ({ page }) => {
  await signIn(page);
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Events' }).first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  const modal = page.getByRole('heading', { name: 'Manage Events' });
  await expect(modal).toBeVisible();
  // Focus moved into the dialog, and Tab never leaves it.
  const outside = [];
  const noRing = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const info = await focusInfo(page);
    if (info && !info.inModal) {
      outside.push(`${info.tag}:${info.label}`);
    }
    if (info && info.inModal && !info.visibleRing) {
      noRing.push(`${info.tag}:${info.label}`);
    }
  }
  expect(outside, 'focus escaped the open manager').toEqual([]);
  expect(noRing, 'manager controls with no visible focus ring').toEqual([]);
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
});

// KNOWN, in Apostrophe 4.34 itself (reported on LGC-57): closing a manager or
// editor with Escape or Exit drops focus to the page body, so a keyboard user
// starts again from the top of the page. Declared as an expected failure so
// the suite stays green and turns red, as a prompt to delete this marker, the
// day an Apostrophe upgrade returns focus to the button that opened it.
test('focus returns to the Events button after the manager closes (Apostrophe core drops it)', async ({ page }) => {
  test.fail(true, 'Apostrophe 4.34 does not restore focus after closing a manager');
  await signIn(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Events' }).first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Manage Events' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Manage Events' })).toBeHidden();
  await page.waitForTimeout(1500);
  const after = await focusInfo(page);
  expect(after && after.label).toContain('Events');
});

// The focused element's text once focus has held still for two animation frames.
async function settledFocusLabel(page) {
  return page.evaluate(() => new Promise(resolve => {
    let last = document.activeElement;
    let still = 0;
    const tick = () => {
      const now = document.activeElement;
      still = now === last ? still + 1 : 0;
      last = now;
      if (still >= 2) {
        resolve(now ? now.textContent.trim() : '');
      } else {
        window.requestAnimationFrame(tick);
      }
    };
    window.requestAnimationFrame(tick);
  }));
}

// Opens the first event's editor from the keyboard, then tabs through it.
// `dirty` types into Place first, which enables Update and its menu arrow (the
// icon-only primary button Apostrophe names 'Provide a Button Label').
async function walkEditor(page, { dirty = false } = {}) {
  await signIn(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Events' }).first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Manage Events' })).toBeVisible();
  // A row's title is a button or link in the table: reach it with Tab.
  // LGC-202: the manager moves focus itself as its rows render, so a Tab sent
  // straight after the last one can be undone, and the loop runs out (1 run in
  // 10). Read focus only once it has stopped moving: the same element on two
  // successive animation frames.
  let opened = false;
  for (let i = 0; i < 60 && !opened; i++) {
    await page.keyboard.press('Tab');
    const label = await settledFocusLabel(page);
    if (/Sunday worship|Gospel|Fellowship/i.test(label || '')) {
      await page.keyboard.press('Enter');
      opened = true;
    }
  }
  expect(opened, 'an event row is reachable by Tab and opens with Enter').toBe(true);
  await expect(page.getByLabel('Place')).toBeVisible();
  // LGC-201: Apostrophe focuses its Update button as the editor opens, then
  // disables it (nothing is changed yet). Chrome keeps the disabled button as
  // `document.activeElement` for a moment, so a Tab sent at once lands on the
  // next disabled button, the menu arrow, which has no ring because it is
  // disabled and loses focus a frame later. A user sees none of this. Wait for
  // that focus fix-up to finish before walking.
  await page.waitForFunction(() => !document.activeElement || !document.activeElement.disabled);
  if (dirty) {
    await page.getByLabel('Place').fill('Fellowship hall');
    await expect(page.locator('.apos-button-split__button button')).toBeEnabled();
  }
  const walk = {
    outside: [],
    noRing: [],
    dateTimeNoRing: [],
    unpainted: [],
    stops: new Set()
  };
  for (let i = 0; i < 50; i++) {
    await page.keyboard.press('Tab');
    const info = await focusInfo(page);
    if (!info) {
      continue;
    }
    const name = `${info.tag}${info.type ? `[${info.type}]` : ''}:${info.label}`;
    walk.stops.add(name);
    if (!info.inModal) {
      walk.outside.push(name);
    } else if (/^(date|time)$/.test(info.type)) {
      if (!info.paintedRing) {
        walk.dateTimeNoRing.push(name);
      }
    } else if (!info.visibleRing) {
      walk.noRing.push(name);
    }
    if (info.inModal && info.tag === 'button' && !info.paintedRing) {
      walk.unpainted.push(name);
    }
  }
  return walk;
}

test('an event opens in the editor by keyboard, and Tab stays inside it with a visible ring', async ({ page }) => {
  const walk = await walkEditor(page);
  console.log('Editor tab stops:', [ ...walk.stops ].join(' > '));
  expect(walk.outside, 'focus escaped the editor').toEqual([]);
  expect(walk.noRing, 'editor controls with no visible focus ring').toEqual([]);
  expect(walk.stops.size).toBeGreaterThan(8);
  await page.keyboard.press('Escape');
  // Escape may ask to confirm discarding changes; none were made.
  await expect(page.getByLabel('Place')).toBeHidden();
});

// LGC-201: the icon-only 'Provide a Button Label' button (Update's menu arrow)
// does draw a ring. It looked ringless in LGC-199 only because the walk reached
// it while it was disabled, a moment after the editor opened. Enabled, it gets
// the same painted ring as Update beside it.
test('Update and its menu arrow show a painted focus ring once the editor has a change', async ({ page }) => {
  const walk = await walkEditor(page, { dirty: true });
  expect(walk.stops.has('button:Update'), 'Update is a tab stop once enabled').toBe(true);
  expect(walk.stops.has('button:Provide a Button Label'), 'the menu arrow is a tab stop once enabled').toBe(true);
  expect(walk.unpainted, 'in-editor buttons without a painted ring').toEqual([]);
  await page.keyboard.press('Escape');
});

// KNOWN, in Apostrophe core (reported on LGC-57): the date and time fields draw
// no focus ring of their own (WCAG 2.4.7, AA). Chrome highlights the focused
// segment and outlines the picker icon natively; the input box gets nothing.
// Marked as an expected failure; it turns red when an upgrade fixes it, which
// is the cue to delete the marker. LGC-199: it passed 19 runs in 20 while it
// measured the loose `visibleRing`; it now uses `paintedRing` (see focusInfo).
test('the date and time fields show a focus ring (Apostrophe core has none)', async ({ page }) => {
  test.fail(true, 'Apostrophe 4.34 draws no focus ring on date and time inputs');
  const walk = await walkEditor(page);
  expect(walk.dateTimeNoRing).toEqual([]);
});

test('axe finds nothing on the open admin bar and the Events manager', async ({ page }) => {
  await signIn(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Events' }).first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Manage Events' })).toBeVisible();
  // LGC-112: the manager fades in. Visible is not finished, and axe measured
  // colours mid-fade (32 or 9 contrast failures, 9 runs in 10). Wait until no
  // animation or transition is still running anywhere in the modal tree.
  await page.waitForFunction(() => {
    const root = document.querySelector('#apos-modals');
    return root && root.getAnimations({ subtree: true }).every(a => a.playState !== 'running');
  });
  const results = await new AxeBuilder({ page })
    .withTags([ 'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa' ])
    .include('#apos-modals')
    .analyze();
  expect(results.violations.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});
