import { expect, expectAccessible, test } from '../support/test';

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: the review screen and the posted invoice, on a phone, are accessible`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expectAccessible(page, `the landing page (${scheme}, phone)`);
    await page.getByRole('button', { name: 'Open the demo shop' }).click();
    await expect(page.getByRole('heading', { name: 'Stock', level: 1 })).toBeVisible();
    await expectAccessible(page, `Stock with the demo banner (${scheme}, phone)`);

    await page.goto('/#/scan');
    await page.getByRole('button', { name: 'Open this invoice (A price the AI misread)' }).click();
    await expect(page.getByRole('heading', { name: 'Check the invoice', level: 1 })).toBeVisible({ timeout: 30_000 });
    await expectAccessible(page, `the review screen with a mismatch (${scheme}, phone)`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    // The dialog for choosing a product.
    await page.locator('.line').first().getByRole('button', { name: /product/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectAccessible(page, `the product picker (${scheme}, phone)`);
    await page.keyboard.press('Escape');
  });
}
