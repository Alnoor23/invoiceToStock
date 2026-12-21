import type { Page } from '@playwright/test';
import { expect, expectAccessible, fixture, test } from '../support/test';

const toast = (page: Page, text: string | RegExp) => expect(page.locator('.toast', { hasText: text })).toBeVisible();
const row = (page: Page, name: string | RegExp) => page.getByRole('row', { name });

async function openDemo(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A stock book for a small shop', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Open the demo shop' }).click();
  await expect(page.getByRole('heading', { name: 'Stock', level: 1 })).toBeVisible();
}

/** Says yes to every suggested product. Each answer removes its button, so the first one is clicked until none is left. */
async function confirmSuggestions(page: Page) {
  const yes = page.getByRole('button', { name: /Yes, this one/ });
  while ((await yes.count()) > 0) await yes.first().click();
}

const openSample = async (page: Page, title: string) => {
  await page.goto('/#/scan');
  await page.getByRole('button', { name: `Open this invoice (${title})` }).click();
  await expect(page.getByRole('heading', { name: 'Check the invoice', level: 1 })).toBeVisible({ timeout: 30_000 });
};

test('the landing page opens a demo shop that is clearly a demo, with a shop already in it', async ({ page }) => {
  await page.goto('/');
  await expectAccessible(page, 'the landing page');
  await page.getByRole('button', { name: 'Open the demo shop' }).click();

  await expect(page.getByRole('heading', { name: 'Stock', level: 1 })).toBeVisible();
  await expect(page.locator('.demo-banner')).toContainText('You are in a demo shop with made-up data. It will be deleted in');
  await expect(page.getByRole('row')).not.toHaveCount(0);
  await expect(row(page, /Cerveja lager 33 cl/)).toContainText('0 unit');
  await expect(row(page, /Leite meio-gordo 1 L/)).toBeVisible();
  await expect(page.locator('.attention')).toContainText('to order');
  await expectAccessible(page, 'the demo stock page');

  // Settings explain the demo instead of asking for a key it cannot use.
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByText('This demo reads its three sample invoices from saved results')).toBeVisible();
  await expect(page.getByLabel('API key')).toHaveCount(0);
});

test('sample 1, a clean delivery: every line is found by its barcode and the totals match the code', async ({ page }) => {
  await openDemo(page);
  const before = await row(page, /Pão de forma/).innerText();
  await expect(row(page, /Pão de forma/)).toContainText('4 unit');

  await openSample(page, 'A clean delivery');
  await expect(page.locator('.seal-title')).toHaveText('Matches the invoice code');
  await expect(page.locator('.line')).toHaveCount(5);
  await expect(page.locator('.line .mark-ok', { hasText: 'Found by barcode' })).toHaveCount(5);
  await expectAccessible(page, 'the review screen for sample 1');

  await page.getByRole('button', { name: 'Add to stock' }).click();
  await toast(page, 'Added 5 lines to stock.');
  await page.getByRole('link', { name: 'See stock' }).click();
  await expect(row(page, /Pão de forma/)).toContainText('16 unit'); // 4 + 12
  expect(before).toContain('4');

  // The same sample again is the same picture: the app says so and shows the invoice that exists, instead of adding it twice.
  await page.goto('/#/scan');
  await page.getByRole('button', { name: 'Open this invoice (A clean delivery)' }).click();
  await toast(page, /already/i);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('A2026/2314');
  await expect(page.getByRole('button', { name: 'Add to stock' })).toHaveCount(0);
});

test('sample 2, a price the AI misread: the totals disagree with the code until the price is fixed', async ({ page }) => {
  await openDemo(page);
  await openSample(page, 'A price the AI misread');
  await expect(page.locator('.seal-title')).toHaveText('Does not match the invoice code');
  await expect(page.locator('.seal')).toContainText('€');

  // The three lines have no barcode: the app suggests products and waits for a yes.
  await confirmSuggestions(page);

  // With the lines settled, the one thing left is the total, and the add button leads straight to it.
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await expect(page.locator('#accept-mismatch')).toBeFocused();

  // The beer's price was read as 0.62; the picture says 0.52. Fixing it makes the totals agree.
  const beer = page.locator('.line', { hasText: 'Cerveja' }).first();
  // Typed key by key, as a person does: "0", then "0," (not a number yet), then "0,5" and "0,52". The total must still follow.
  const price = beer.getByLabel('Price each (€)');
  await price.click();
  await price.press('ControlOrMeta+A');
  await price.pressSequentially('0,52', { delay: 120 });
  await expect(beer.getByLabel('Line total (€)')).toHaveValue(/^49[.,]92/);
  await expect(page.locator('.seal-title')).toHaveText('Matches the invoice code');
  await expect(page.locator('#accept-mismatch')).toHaveCount(0);

  await page.getByRole('button', { name: 'Add to stock' }).click();
  await toast(page, 'Added 3 lines to stock.');
  await page.getByRole('link', { name: 'See stock' }).click();
  await expect(row(page, /Cerveja lager 33 cl/)).toContainText('96 unit');
});

test('sample 3, fresh goods and a new product: best-before dates arrive with the delivery', async ({ page }) => {
  await openDemo(page);
  await openSample(page, 'Fresh goods and a new product');
  await expect(page.locator('.seal-title')).toHaveText('Matches the invoice code');
  const apples = page.locator('.line', { hasText: 'Maçã Gala' });
  await expect(apples.getByLabel('Best before')).toHaveValue('2027-01-05');
  await expect(apples).toContainText('No product chosen yet');

  // A product the shop has never had is added from the line itself.
  await apples.getByRole('button', { name: 'Choose or add product' }).click();
  await page.getByRole('dialog', { name: 'Choose the product' }).getByRole('button', { name: 'Add as a new product' }).click();
  const create = page.getByRole('dialog', { name: 'Add a new product' });
  await expect(create.getByLabel('Name')).toHaveValue(/Maçã Gala/);
  await create.getByLabel('Unit').fill('kg');
  await create.getByRole('button', { name: 'Add and use it' }).click();
  await expect(apples.locator('.product-name')).toContainText('Maçã Gala');

  await confirmSuggestions(page);
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await toast(page, 'Added 3 lines to stock.');
  await page.getByRole('link', { name: 'See stock' }).click();
  await expect(row(page, /Maçã Gala/)).toContainText('20 kg');
});

test('a picture of the visitor’s own is explained, not failed: the demo has no AI key', async ({ page }) => {
  await openDemo(page);
  await page.goto('/#/scan');
  // A picture of an invoice that is not one of the three samples. The code on it is still read; the lines are not.
  await page.locator('input[type=file]:not([capture])').setInputFiles(fixture('invoice-second.jpg'));
  await expect(page.locator('.toast', { hasText: 'The demo can only read its three sample invoices' })).toBeVisible({ timeout: 30_000 });
});

test('Insights in the demo: lists from two weeks of sales, and a summary written without AI', async ({ page }) => {
  await openDemo(page);
  await page.goto('/#/insights');
  const reorder = page.getByRole('region', { name: /Order soon/ });
  await expect(reorder.locator('.insight-row').first()).toContainText('Cerveja lager 33 cl');
  await expect(reorder.locator('.insight-row').first()).toContainText('Out of stock');
  await expect(reorder).toContainText('Pão de forma');
  await expect(reorder).toContainText('Azeite virgem extra 750 ml');

  const expiring = page.getByRole('region', { name: /Best-before dates/ });
  await expect(expiring.locator('.insight-row', { hasText: 'Pão de forma' }).locator('.when')).toHaveText('Expired yesterday');
  await expect(expiring.locator('.insight-row', { hasText: 'Ovos' }).locator('.when')).toHaveText('Expires in 4 days');
  await expect(expiring.locator('.insight-row', { hasText: 'Bananas' }).locator('.when')).toHaveText('Expires in 2 days');
  await expect(expiring.locator('.insight-row', { hasText: 'Leite' }).locator('.when')).toHaveText('Expires in 21 days');

  const slow = page.getByRole('region', { name: /Not selling/ });
  await expect(slow).toContainText('Bolacha Maria 200 g');
  await expect(slow).toContainText('Açúcar 1 kg');

  await page.getByRole('button', { name: 'Write a short summary' }).click();
  await expect(page.locator('.digest-text')).toContainText('Order first: Cerveja lager 33 cl (out of stock)');
  await expect(page.getByText('The demo has no AI, so it does not write its own sentences.')).toBeVisible();
  await expectAccessible(page, 'Insights in the demo');
});

test('each visitor gets a shop of their own, and ending the demo deletes it', async ({ browser, page }) => {
  await openDemo(page);
  await page.goto('/#/stock');
  await row(page, /Café moído/).getByRole('button', { name: /Record change/ }).click();
  const dialog = page.getByRole('dialog', { name: /Record a change: Café/ });
  await dialog.getByLabel('Stock came in').check();
  await dialog.getByLabel(/Quantity/).fill('10');
  await dialog.getByRole('button', { name: 'Record change' }).click();
  await expect(row(page, /Café moído/)).toContainText('19 unit');

  // A second visitor sees the shop as it started.
  const other = await browser.newContext();
  const second = await other.newPage();
  await openDemo(second);
  await expect(row(second, /Café moído/)).toContainText('9 unit');
  await other.close();

  // Ending the demo signs out, and the shop's data is gone for good: the session no longer works.
  await page.getByRole('button', { name: 'End demo now' }).click();
  await expect(page.getByRole('heading', { name: 'A stock book for a small shop', level: 1 })).toBeVisible();
  expect((await page.request.get('/api/stock')).status()).toBe(401);
});
