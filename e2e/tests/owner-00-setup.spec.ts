import { OWNER_STATE } from '../playwright.config';
import { OWNER, expect, expectAccessible, setupCode, test } from '../support/test';

test('a new installation asks for the setup code from the server log, then opens the shop', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Set up your shop', level: 1 })).toBeVisible();
  await expectAccessible(page, 'the setup screen');

  // Nothing but the owner account can be created from here, and only with the code.
  await page.getByLabel('Setup code').fill('AAAA-BBBB-CCCC');
  await page.getByLabel('Shop name').fill(OWNER.shop);
  await page.getByLabel('Your email').fill(OWNER.email);
  await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Incorrect. Look for it in the server log.')).toBeVisible();
  await expect(page.getByLabel('Setup code')).toHaveAttribute('aria-invalid', 'true');

  // A short password is refused with a message next to the field.
  await page.getByLabel('Setup code').fill(setupCode('owner'));
  await page.getByLabel('Password', { exact: true }).fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('aria-invalid', 'true');

  await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Stock', level: 1 })).toBeVisible();
  await expect(page.locator('.shop')).toHaveText(OWNER.shop);
  await expect(page.getByText('No products yet')).toBeVisible();
  await expect(page.locator('.demo-banner')).toHaveCount(0);

  // The code is single use: once the account exists the setup screen is gone.
  const again = await context.request.post('/api/setup', {
    headers: { origin: new URL(page.url()).origin },
    data: { setupCode: setupCode('owner'), shopName: 'Another', email: 'another@example.com', password: OWNER.password },
  });
  expect(again.status()).toBeGreaterThanOrEqual(400);
});

test('signing in with a wrong and then the right password, and signing out', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  await expectAccessible(page, 'the sign-in screen');

  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill('wrong password here');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.form-error')).toHaveText('Incorrect email or password');

  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Stock', level: 1 })).toBeVisible();

  // Signing out ends the session, and the sign-in screen comes back.
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();

  // The other owner tests start from a signed-in browser.
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Stock', level: 1 })).toBeVisible();
  await context.storageState({ path: OWNER_STATE });
});
