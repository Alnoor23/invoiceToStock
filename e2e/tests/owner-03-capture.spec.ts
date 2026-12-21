import type { Page } from '@playwright/test';
import { MILK, expect, expectAccessible, fakeAi, fixture, inDays, invoiceAnswer, test } from '../support/test';

const gallery = (page: Page) => page.locator('input[type=file]:not([capture])');
const toast = (page: Page, text: string | RegExp) => expect(page.locator('.toast', { hasText: text })).toBeVisible();

async function openScan(page: Page) {
  await page.goto('/#/scan');
  await expect(page.getByRole('heading', { name: 'Scan an invoice', level: 1 })).toBeVisible();
}

/** What the fake AI "reads" from invoice-ok.jpg: the totals add up to the fiscal QR code on the picture. */
const okAnswer = () =>
  invoiceAnswer({
    number: 'FT 2026/1',
    lines: [
      { description: 'Leite UHT meio gordo 1L', ean: MILK.ean, supplierCode: 'LT01', quantity: 24, unitPrice: 0.62, vatRate: 6 },
      { description: 'Agua 1.5L', supplierCode: 'AG15', quantity: 6, unit: 'cx', unitPrice: 2.4, vatRate: 23 },
    ],
  });

test.beforeEach(async () => {
  await fakeAi.reset();
});

test('a photo with a matching invoice code: lines are read, products found, and stock goes up', async ({ page }) => {
  await fakeAi.queue(okAnswer());
  await openScan(page);
  await expectAccessible(page, 'the scan screen');

  await gallery(page).setInputFiles(fixture('invoice-ok.jpg'));
  await expect(page.getByRole('heading', { name: 'Check the invoice', level: 1 })).toBeVisible({ timeout: 30_000 });

  // The invoice code on the picture is authoritative for the header, and the lines are checked against its totals.
  await expect(page.locator('.seal-title')).toHaveText('Matches the invoice code');
  await expect(page.getByLabel('Invoice number')).toHaveValue('FT 2026/1');
  await expect(page.getByLabel('Supplier tax number (NIF)')).toHaveValue('500000000');
  await expect(page.getByLabel('Supplier', { exact: true })).toHaveValue('Distribuidora Exemplo, Lda');
  await expect(page.locator('.line')).toHaveCount(2);
  await expect(page.locator('.line').first()).toContainText(MILK.name);
  await expectAccessible(page, 'the review screen');

  // The water has no barcode: the app suggests a product, and nothing is added until the owner agrees.
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await expect(page.locator('#invoice-issues')).toBeFocused();
  await expect(page.getByRole('heading', { name: 'To fix before adding to stock' })).toBeVisible();
  await page.locator('.line').nth(1).getByRole('button', { name: /Yes, this one/ }).first().click();
  await expect(page.getByRole('heading', { name: 'To fix before adding to stock' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Add to stock' }).click();
  await toast(page, 'Added 2 lines to stock.');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('FT 2026/1');
  await expect(page.locator('.posted-lines')).toContainText(MILK.name);
  await expectAccessible(page, 'the posted invoice');

  await page.getByRole('link', { name: 'See stock' }).click();
  // 24 left after the count in the catalog tests, plus 24 delivered; the water was 0, plus 6.
  await expect(page.getByRole('row', { name: /Leite UHT/ })).toContainText('48 unit');
  await expect(page.getByRole('row', { name: /Água 1.5 L/ })).toContainText('6 unit');

  // The AI was asked once, and was told about a picture.
  expect(await fakeAi.requests()).toHaveLength(1);
});

test('the same picture again is recognised as a duplicate and opens the invoice that exists', async ({ page }) => {
  await openScan(page);
  await gallery(page).setInputFiles(fixture('invoice-ok.jpg'));
  await toast(page, /already|duplicate/i);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('FT 2026/1');
  expect(await fakeAi.requests()).toHaveLength(0); // no second reading, no second charge
});

test('a total that does not match the code blocks the add until it is fixed or knowingly accepted', async ({ page }) => {
  // The picture says 20.00 at 23% but the AI read lines worth 14.40.
  await fakeAi.queue(
    invoiceAnswer({
      number: 'FT 2026/2',
      lines: [
        { description: 'Leite UHT meio gordo 1L', ean: MILK.ean, quantity: 24, unitPrice: 0.62, vatRate: 6 },
        { description: 'Água 1.5 L', quantity: 6, unit: 'cx', unitPrice: 2.4, vatRate: 23 },
      ],
    }),
  );
  await openScan(page);
  await gallery(page).setInputFiles(fixture('invoice-mismatch.jpg'));
  await expect(page.getByRole('heading', { name: 'Check the invoice', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.seal-title')).toHaveText('Does not match the invoice code');
  await page.locator('.line').nth(1).getByRole('button', { name: /Yes, this one/ }).first().click().catch(() => undefined);

  await page.getByRole('button', { name: 'Add to stock' }).click();
  await expect(page.locator('#accept-mismatch')).toBeFocused();
  await toast(page, /Fix|match/i);

  // Accepting is a deliberate, visible act.
  await page.locator('#accept-mismatch').check();
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await toast(page, /Added 2 lines to stock/);
});

test('when the AI answers with nonsense the owner is told, and the invoice is still there to type into', async ({ page }) => {
  await fakeAi.queue('this is not json', 'still not json');
  await openScan(page);
  await gallery(page).setInputFiles(fixture('invoice-unreadable.jpg'));
  await toast(page, 'The AI could not read this invoice');
  await expect(page.getByRole('heading', { name: 'Check the invoice', level: 1 })).toBeVisible();
  await expect(page.getByLabel('Invoice number')).toHaveValue('FT 2026/5'); // the code on the picture still filled the header
  await expect(page.locator('.line')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a line' })).toBeVisible();
  await page.getByRole('button', { name: 'Discard' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /^Discard/ }).click();
  await toast(page, 'Discarded');
});

test('a file that is not a picture is refused with a clear message', async ({ page }) => {
  await openScan(page);
  await gallery(page).setInputFiles(fixture('not-a-picture.txt'));
  await expect(page.locator('.toast-error')).toContainText('This file is not a picture');
  await expect(page.getByRole('heading', { name: 'Scan an invoice', level: 1 })).toBeVisible();
});

test('best-before dates read from the invoice are kept with the delivery', async ({ page }) => {
  // 20 kg of bananas at 0.60 is the 12.00 at 6% that the code on this picture says.
  await fakeAi.queue(
    invoiceAnswer({
      number: 'FT 2026/4',
      lines: [{ description: 'Banana Cavendish', quantity: 20, unit: 'kg', unitPrice: 0.6, vatRate: 6, expiryDate: inDays(2) }],
    }),
  );
  await openScan(page);
  await gallery(page).setInputFiles(fixture('invoice-expiry.jpg'));
  await expect(page.locator('.seal-title')).toHaveText('Matches the invoice code', { timeout: 30_000 });
  const line = page.locator('.line').first();
  await expect(line.getByLabel('Best before')).toHaveValue(inDays(2));
  // "Banana Cavendish" is too different from "Bananas" for the app to suggest it, so the owner picks the product.
  await expect(line).toContainText('No product chosen yet');
  await line.getByRole('button', { name: 'Choose or add product' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose the product' });
  await picker.getByLabel('Search your products').fill('banana');
  await picker.getByRole('button', { name: /Bananas/ }).click();
  await expect(line.locator('.product-name')).toHaveText('Bananas');
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await toast(page, 'Added 1 lines to stock.');
  await page.getByRole('link', { name: 'See stock' }).click();
  await expect(page.getByRole('row', { name: /Bananas/ })).toContainText('20 kg');
});

test('an invoice typed in by hand, with a new product made on the spot', async ({ page }) => {
  await openScan(page);
  await page.getByRole('button', { name: /type it in by hand/i }).click();
  await expect(page.getByRole('heading', { name: 'Check the invoice', level: 1 })).toBeVisible();
  await expect(page.locator('.seal-title')).toHaveText('No invoice code scanned');

  await page.getByLabel('Supplier', { exact: true }).fill('Laticínios do Vale');
  await page.getByLabel('Invoice number').fill('FT 2026/9');
  await page.getByLabel('Invoice date').fill('2026-03-20');
  await page.getByRole('button', { name: 'Add a line' }).click();
  const line = page.locator('.line').first();
  await line.getByLabel('Description').fill('Iogurte natural 125 g');
  await line.getByLabel('Quantity').fill('12');
  await line.getByLabel('Price each (€)').fill('0,45');
  await line.getByLabel('VAT %').selectOption('6');
  await expect(line.getByLabel('Line total (€)')).toHaveValue(/^5[.,]4/); // follows quantity × price until typed over

  await page.getByRole('button', { name: 'Add to stock' }).click();
  await expect(page.locator('#invoice-issues')).toBeFocused(); // the line has no product yet
  await line.getByRole('button', { name: 'Choose or add product' }).click();
  await page.getByRole('dialog', { name: 'Choose the product' }).getByRole('button', { name: 'Add as a new product' }).click();
  const create = page.getByRole('dialog', { name: 'Add a new product' });
  await create.getByLabel('Name').fill('Iogurte natural 125 g');
  await create.getByRole('button', { name: 'Add and use it' }).click();

  await page.getByRole('button', { name: 'Add to stock' }).click();
  await toast(page, 'Added 1 lines to stock.');
  await page.getByRole('link', { name: 'See stock' }).click();
  await expect(page.getByRole('row', { name: /Iogurte natural/ })).toContainText('12 unit');
});
