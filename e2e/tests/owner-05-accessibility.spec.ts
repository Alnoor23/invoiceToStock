import { expect, expectAccessible, test } from '../support/test';

// Every screen, in light and dark, on a desktop and on a phone. The settings test left the theme on "match my device".

const SCREENS = [
  { route: 'stock', heading: 'Stock' },
  { route: 'scan', heading: 'Scan an invoice' },
  { route: 'insights', heading: 'Insights' },
  { route: 'products', heading: 'Products' },
  { route: 'suppliers', heading: 'Suppliers' },
  { route: 'settings', heading: 'Settings' },
] as const;

const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;

for (const size of SIZES) {
  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`${size.name}, ${scheme}`, () => {
      test.use({ viewport: { width: size.width, height: size.height }, colorScheme: scheme });

      for (const screen of SCREENS) {
        test(`${screen.heading} has no accessibility problems and does not scroll sideways`, async ({ page }) => {
          await page.goto(`/#/${screen.route}`);
          const heading = page.getByRole('heading', { name: screen.heading, level: 1 });
          await expect(heading).toBeVisible();
          await expect(page.locator('.insight-row, .table, .empty, .samples, .panel').first()).toBeVisible();
          await expectAccessible(page, `${screen.heading} (${size.name}, ${scheme})`);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow, 'Horizontal overflow in pixels').toBeLessThanOrEqual(0);
        });
      }
    });
  }
}

test('keyboard: the skip link jumps to the content, and each tab moves focus to its heading', async ({ page }) => {
  await page.goto('/#/stock');
  await expect(page.getByRole('heading', { name: 'Stock', level: 1 })).toBeVisible();
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#content')).toBeFocused();

  for (const screen of SCREENS.slice(1)) {
    await page.getByRole('navigation').getByRole('link', { name: screen.route === 'scan' ? 'Scan' : screen.heading, exact: true }).click();
    await expect(page.getByRole('heading', { name: screen.heading, level: 1 })).toBeFocused();
    await expect(page).toHaveTitle(new RegExp(`^${screen.route === 'scan' ? 'Scan' : screen.heading} - `));
  }
});

test('the current tab is marked, and focus rings are visible', async ({ page }) => {
  await page.goto('/#/products');
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Products' })).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement as Element);
    return { width: parseFloat(style.outlineWidth), style: style.outlineStyle };
  });
  expect(outline.style).not.toBe('none');
  expect(outline.width).toBeGreaterThanOrEqual(2);
});

test('motion is switched off for people who ask for less of it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#/settings');
  const durations = await page.evaluate(() =>
    [...document.querySelectorAll('button, a, .toast, dialog')].map((element) => getComputedStyle(element).transitionDuration + '|' + getComputedStyle(element).animationDuration),
  );
  for (const value of durations) {
    for (const part of value.split(/[|,]/)) expect(parseFloat(part), value).toBeLessThanOrEqual(0.01);
  }
});
