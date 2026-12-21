import { expect, expectAccessible, fakeAi, inDays, test } from '../support/test';

// By now the earlier tests have left: 72 milk (minimum 12), 12 water (minimum 6), 20 kg of bananas that are best before
// in two days, and a few other products. Almost nothing has been sold, so slow sellers cannot be judged yet.

test('the Stock page says what needs doing today, and links to Insights', async ({ page }) => {
  // The shelf is counted and there are only 4 bottles of water left, which is under the minimum of 6.
  await page.goto('/#/stock');
  await page.getByRole('row', { name: /Água/ }).getByRole('button', { name: /Count/ }).click();
  await page.getByRole('dialog', { name: /Count the shelf: Água/ }).getByLabel(/on the shelf/).fill('4');
  await page.getByRole('dialog').getByRole('button', { name: 'Save count' }).click();
  await expect(page.getByRole('row', { name: /Água/ })).toContainText('4 unit');

  const strip = page.locator('.attention');
  await expect(strip).toContainText('1 to order');
  await expect(strip).toContainText('1 best-before date close');
  await strip.getByRole('link', { name: 'See what to do' }).click();
  await expect(page.getByRole('heading', { name: 'Insights', level: 1 })).toBeFocused();
});

test('Insights: what to order, what expires, and why slow sellers are not shown yet', async ({ page }) => {
  await page.goto('/#/insights');
  await expect(page.locator('.page-head .summary')).toHaveText('2 things need your attention today.');

  const reorder = page.getByRole('region', { name: /Order soon/ });
  await expect(reorder.getByRole('heading', { name: 'Usually from Distribuidora Exemplo, Lda' })).toBeVisible();
  const water = reorder.locator('.insight-row', { hasText: 'Água 1.5 L' });
  await expect(water).toContainText('Minimum 6');
  // Twice the minimum is 12, less the 4 on the shelf.
  await expect(water.locator('.order-amount')).toHaveText('8');
  await expect(reorder.locator('.insight-row')).toHaveCount(1);

  const expiring = page.getByRole('region', { name: /Best-before dates/ });
  const bananas = expiring.locator('.insight-row', { hasText: 'Bananas' });
  await expect(bananas).toContainText('About 20 kg left');
  await expect(bananas.locator('.when')).toHaveText('Expires in 2 days');
  await expect(bananas.locator('.when')).toHaveClass(/when-soon/);
  await expect(expiring).toContainText('Quantities are estimates');

  await expect(page.getByRole('region', { name: /Not selling/ })).toContainText('Slow sellers show up here once sales or stocktakes are recorded');
  await expectAccessible(page, 'Insights');
});

test('the written summary uses the shop’s AI, and sends names and quantities, never prices or invoices', async ({ page }) => {
  await fakeAi.reset();
  await fakeAi.queue('  Order the water first.\n\nThe bananas should be sold within two days.  ');
  await page.goto('/#/insights');
  await expect(page.getByText('Product names and quantities (never prices or invoices) are sent to your AI provider.')).toBeVisible();
  await page.getByRole('button', { name: 'Write a short summary' }).click();
  await expect(page.locator('.digest-text')).toHaveText('Order the water first. The bananas should be sold within two days.');
  await expect(page.getByText('Written by your AI from the lists below. Check it before you act on it.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Write it again' })).toBeVisible();

  const [request] = await fakeAi.requests();
  const sent = request!.messages.map((message) => message.content).join('\n');
  expect(sent).toContain('Água 1.5 L');
  expect(sent).toContain('Bananas');
  expect(sent).not.toMatch(/€|unitPrice|FT 2026|500000000|owner@example\.com/);
  await expectAccessible(page, 'Insights with a summary');
});

test('a product that is out of stock goes to the top of the list, and recording a delivery clears it', async ({ page }) => {
  await page.goto('/#/stock');
  await page.getByRole('row', { name: /Água/ }).getByRole('button', { name: /Count/ }).click();
  await page.getByRole('dialog', { name: /Count the shelf: Água/ }).getByLabel(/on the shelf/).fill('0');
  await page.getByRole('dialog').getByRole('button', { name: 'Save count' }).click();

  await page.goto('/#/insights');
  const water = page.locator('.insight-row', { hasText: 'Água 1.5 L' });
  await expect(water).toContainText('Out of stock');
  await expect(water).toContainText('12'); // twice the minimum, nothing on the shelf

  await page.goto('/#/stock');
  await page.getByRole('row', { name: /Água/ }).getByRole('button', { name: /Record change/ }).click();
  const dialog = page.getByRole('dialog', { name: /Record a change: Água/ });
  await dialog.getByLabel('Stock came in').check();
  await dialog.getByLabel(/Quantity/).fill('12');
  await dialog.getByRole('button', { name: 'Record change' }).click();
  await page.goto('/#/insights');
  await expect(page.locator('.insight-row', { hasText: 'Água 1.5 L' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: /Order soon/ })).toContainText('Nothing to order');
  expect(inDays(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});
