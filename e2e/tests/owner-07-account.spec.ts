import { OWNER_STATE } from '../playwright.config';
import { OWNER, expect, test } from '../support/test';

const NEXT = 'a different long password';

// The download test runs first: changing the password signs the other sessions out.
test('the shop’s data can be downloaded as spreadsheets that open correctly in Excel', async ({ page }) => {
  await page.goto('/#/settings');
  await page.getByRole('link', { name: 'Download stock now' }).click({ trial: true });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download stock now' }).click()]);
  expect(download.suggestedFilename()).toBe('stock.csv');
  const text = (await (await import('node:fs/promises')).readFile((await download.path())!, 'utf8')).replace(/^\uFEFF/, '');
  expect(text.split('\n')[0]).toContain(';'); // the default format is the one Excel in Portugal expects
  expect(text).toContain('Leite UHT meio-gordo 1 L');
});


test('changing the password: mistakes are explained, the old password stops working, the new one works', async ({ page, context }) => {
  await page.goto('/#/settings');
  const current = page.getByLabel('Current password');
  const next = page.getByLabel('New password', { exact: true });
  const again = page.getByLabel('New password again');
  const submit = page.getByRole('button', { name: 'Change password' });

  await current.fill('not my password');
  await next.fill(NEXT);
  await again.fill(NEXT);
  await submit.click();
  await expect(current).toHaveAttribute('aria-invalid', 'true');

  await current.fill(OWNER.password);
  await again.fill('something else entirely');
  await submit.click();
  await expect(page.getByText('The two new passwords are different')).toBeVisible();

  await next.fill('short');
  await again.fill('short');
  await submit.click();
  await expect(next).toHaveAttribute('aria-invalid', 'true');

  await next.fill(NEXT);
  await again.fill(NEXT);
  await submit.click();
  await expect(page.locator('.toast', { hasText: 'Password changed.' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.form-error')).toHaveText('Incorrect email or password');

  await page.getByLabel('Password').fill(NEXT);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Stock', level: 1 })).toBeVisible();

  // The old session is gone, so the tests that run after this one start from the new one.
  await context.storageState({ path: OWNER_STATE });
});
