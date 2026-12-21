import { expect, test } from '../support/test';

// This project starts Chromium with a fake webcam that shows a picture of an invoice's QR code (see playwright.config.ts).

test('the live scanner reads the QR code from the camera and opens the invoice with its header filled in', async ({ page }) => {
  await page.goto('/#/scan');
  await page.getByRole('button', { name: /Scan the QR code/ }).click();
  await expect(page.getByRole('heading', { name: 'Check the invoice', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.toast', { hasText: 'Found the invoice code' })).toBeVisible();
  await expect(page.getByLabel('Invoice number')).toHaveValue('FT 2026/3');
  await expect(page.getByLabel('Supplier tax number (NIF)')).toHaveValue('500000000');
  // The code gives the header and the totals; the lines come from a photo or are typed in.
  await expect(page.locator('.seal-title')).toBeVisible();
  await expect(page.locator('.line')).toHaveCount(0);
});

test('scanning the same code again opens the invoice that is already there instead of making a second one', async ({ page }) => {
  await page.goto('/#/scan');
  const open = page.locator('.invoice-rows a, .rows a').filter({ hasText: 'FT 2026/3' });
  await page.getByRole('button', { name: /Scan the QR code/ }).click();
  await expect(page.getByRole('heading', { name: 'Check the invoice', level: 1 })).toBeVisible({ timeout: 30_000 });
  const first = new URL(page.url()).hash;

  await page.goto('/#/scan');
  await page.getByRole('button', { name: /Scan the QR code/ }).click();
  await expect(page.getByRole('heading', { name: 'Check the invoice', level: 1 })).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).hash).toBe(first);
  void open;
});
