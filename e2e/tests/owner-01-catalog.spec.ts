import type { Page } from '@playwright/test';
import { MILK, expect, test } from '../support/test';

const toast = (page: Page, text: string | RegExp) => expect(page.locator('.toast', { hasText: text })).toBeVisible();
const row = (page: Page, name: string | RegExp) => page.getByRole('row', { name });

async function addProduct(page: Page, product: { name: string; ean?: string; unit?: string; minStock?: string }) {
  await page.goto('/#/products');
  await page.getByRole('button', { name: 'Add product' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a product' });
  await dialog.getByLabel('Name').fill(product.name);
  if (product.ean) await dialog.getByLabel('Barcode (optional)').fill(product.ean);
  if (product.unit) await dialog.getByLabel('Unit').fill(product.unit);
  if (product.minStock) await dialog.getByLabel('Minimum stock (optional)').fill(product.minStock);
  await dialog.getByRole('button', { name: /^Add product|Save/ }).click();
  await toast(page, `Added ${product.name}`);
}

test('suppliers: a name is required, then add one', async ({ page }) => {
  await page.goto('/#/suppliers');
  await page.getByRole('button', { name: 'Add supplier' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a supplier' });
  await dialog.getByLabel('Tax number, NIF (optional)').fill('500000000');
  await dialog.getByRole('button', { name: /^Add supplier|Save/ }).click();
  await expect(dialog.getByLabel('Name')).toHaveAttribute('aria-invalid', 'true');

  await dialog.getByLabel('Name').fill('Distribuidora Exemplo, Lda');
  await dialog.getByRole('button', { name: /^Add supplier|Save/ }).click();
  await toast(page, 'Added Distribuidora Exemplo, Lda');
  await expect(row(page, /Distribuidora Exemplo/)).toContainText('500000000');
});

test('products: add them, with a barcode check', async ({ page }) => {
  await page.goto('/#/products');
  await page.getByRole('button', { name: 'Add product' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a product' });
  await dialog.getByLabel('Name').fill('Bad barcode');
  await dialog.getByLabel('Barcode (optional)').fill('1234567890123');
  await dialog.getByRole('button', { name: /^Add product|Save/ }).click();
  await expect(dialog.getByLabel('Barcode (optional)')).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await addProduct(page, { ...MILK, unit: 'unit', minStock: '12' });
  await addProduct(page, { name: 'Água 1.5 L', unit: 'unit', minStock: '6' });
  await addProduct(page, { name: 'Bananas', unit: 'kg', minStock: '5' });

  await expect(row(page, /Leite UHT/)).toContainText(MILK.ean);
  await page.getByLabel('Search products by name or barcode').fill('5601234567892');
  await expect(row(page, /Leite UHT/)).toBeVisible();
  await expect(row(page, /Água/)).toHaveCount(0);
});

test('stock: record a delivery and a sale, count the shelf, read the history', async ({ page }) => {
  await page.goto('/#/stock');
  await expect(page.getByText('3 products need attention.')).toBeVisible(); // nothing in stock yet, minimums set

  await row(page, /Leite UHT/).getByRole('button', { name: /Record change/ }).click();
  let dialog = page.getByRole('dialog', { name: /Record a change: Leite/ });
  await dialog.getByLabel('Stock came in').check();
  await dialog.getByLabel('Quantity (unit)').fill('0');
  await dialog.getByRole('button', { name: 'Record change' }).click();
  await expect(dialog.getByLabel('Quantity (unit)')).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByLabel('Quantity (unit)').fill('30');
  await expect(dialog.getByText('Stock will go from 0 to 30.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Record change' }).click();
  await expect(row(page, /Leite UHT/)).toContainText('30 unit');

  await row(page, /Leite UHT/).getByRole('button', { name: /Record change/ }).click();
  dialog = page.getByRole('dialog', { name: /Record a change: Leite/ });
  await dialog.getByLabel('Stock went out').check();
  await dialog.getByLabel('Reason').selectOption({ label: 'Sale' });
  await dialog.getByLabel('Quantity (unit)').fill('4');
  await dialog.getByRole('button', { name: 'Record change' }).click();
  await expect(row(page, /Leite UHT/)).toContainText('26 unit');

  // A count sets the shelf to what is really there; the difference is recorded.
  await row(page, /Leite UHT/).getByRole('button', { name: /Count/ }).click();
  dialog = page.getByRole('dialog', { name: /Count the shelf: Leite/ });
  await dialog.getByLabel('How many unit are on the shelf?').fill('24');
  await dialog.getByRole('button', { name: 'Save count' }).click();
  await expect(row(page, /Leite UHT/)).toContainText('24 unit');

  await row(page, /Leite UHT/).getByRole('button', { name: /History/ }).click();
  dialog = page.getByRole('dialog', { name: /History: Leite/ });
  await expect(dialog.getByRole('row')).toHaveCount(4); // header + three entries
  await expect(dialog).toContainText('+30');
  await expect(dialog).toContainText('−4');
  await expect(dialog).toContainText('−2');
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(dialog).toBeHidden();
});

test('stock: the low-stock filter, and keyboard use of dialogs', async ({ page }) => {
  await page.goto('/#/stock');
  // Water and bananas have a minimum and nothing on the shelf yet.
  await expect(page.getByText('2 products need attention.')).toBeVisible();
  await page.getByRole('button', { name: /Needs attention/ }).click();
  await expect(row(page, /Água/)).toBeVisible();
  await expect(row(page, /Leite/)).toHaveCount(0);
  await page.getByRole('button', { name: /Needs attention/ }).click();

  // A dialog opens with focus inside, Escape closes it, and focus returns to the button that opened it.
  const opener = row(page, /Bananas/).getByRole('button', { name: /Record change/ });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: /Record a change: Bananas/ });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.closest('dialog') !== null)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('products: a product with history is archived instead of deleted, and can come back', async ({ page }) => {
  await addProduct(page, { name: 'Produto para apagar' });
  await addProduct(page, { name: 'Produto com histórico' });

  // Never used: deleted for good.
  await row(page, /Produto para apagar/).getByRole('button', { name: /Delete/ }).click();
  await page.getByRole('dialog', { name: /Delete Produto para apagar\?/ }).getByRole('button', { name: 'Delete product' }).click();
  await toast(page, 'Deleted Produto para apagar');
  await expect(row(page, /Produto para apagar/)).toHaveCount(0);

  // With history: the app offers to archive it, and keeps the history.
  await page.goto('/#/stock');
  await page.getByLabel('Search products by name or barcode').fill('histórico');
  await row(page, /Produto com histórico/).getByRole('button', { name: /Record change/ }).click();
  const move = page.getByRole('dialog', { name: /Record a change/ });
  await move.getByLabel('Stock came in').check();
  await move.getByLabel('Quantity (unit)').fill('3');
  await move.getByRole('button', { name: 'Record change' }).click();
  await expect(row(page, /Produto com histórico/)).toContainText('3 unit');

  await page.goto('/#/products');
  await row(page, /Produto com histórico/).getByRole('button', { name: /Delete/ }).click();
  const confirm = page.getByRole('dialog', { name: /Delete Produto com histórico\?/ });
  await confirm.getByRole('button', { name: 'Delete product' }).click();
  await expect(confirm.getByRole('alert')).toContainText(/history/i);
  await confirm.getByRole('button', { name: 'Archive instead' }).click();
  await toast(page, 'Archived Produto com histórico');
  await expect(row(page, /Produto com histórico/)).toHaveCount(0);

  await page.getByLabel('Show archived').check();
  await expect(row(page, /Produto com histórico/)).toContainText('Archived');
  await row(page, /Produto com histórico/).getByRole('button', { name: /Restore/ }).click();
  await toast(page, 'Restored Produto com histórico');
});
