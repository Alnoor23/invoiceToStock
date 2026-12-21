import { OWNER, connectFakeAi, expect, expectAccessible, fakeAi, test } from '../support/test';

test('shop name: an empty name is refused, a new one shows in the header and survives a reload', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  const name = page.getByLabel('Shop name');
  await name.fill('');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(name).toHaveAttribute('aria-invalid', 'true');

  await name.fill('Mercearia Nova');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.locator('.toast', { hasText: 'Shop name saved' })).toBeVisible();
  await expect(page.locator('.shop')).toHaveText('Mercearia Nova');
  await page.reload();
  await expect(page.locator('.shop')).toHaveText('Mercearia Nova');
  await expect(page).toHaveTitle(/Settings - Mercearia Nova/);

  await name.fill(OWNER.shop);
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.locator('.shop')).toHaveText(OWNER.shop);
});

test('appearance: dark mode, larger text and another accent apply at once and are remembered', async ({ page }) => {
  await page.goto('/#/settings');
  const html = page.locator('html');

  await page.getByLabel('Dark', { exact: true }).check();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('Larger', { exact: true }).check();
  await expect(html).toHaveAttribute('data-text', 'larger');
  await page.getByLabel('Teal').check();
  await expect(html).toHaveAttribute('data-accent', 'teal');

  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(html).toHaveAttribute('data-text', 'larger');
  await expect(html).toHaveAttribute('data-accent', 'teal');
  await expectAccessible(page, 'Settings in dark mode with larger text and the teal accent');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('20px');

  await page.getByLabel('Match my device').check();
  await page.getByLabel('Normal', { exact: true }).check();
  await page.getByLabel('Cobalt').check();
  await expect(html).toHaveAttribute('data-accent', 'cobalt');
  await expect(html).not.toHaveAttribute('data-text', /.+/);
  await expect(html).not.toHaveAttribute('data-theme', /dark|light/);
});

test('the FAQ explains free keys with links that open in a new tab, and says plans change', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Questions about AI keys' })).toBeVisible();
  await page.getByText('How do I get a free key?').click();
  await expect(page.getByText('Plans and screens change, so what you see may differ')).toBeVisible();
  await expect(page.getByText('Free plans have limits.')).toBeVisible();
  const links = page.locator('#faq-free-key a');
  await expect(links).toHaveCount(3);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
  }
  await page.getByText('What is sent, and who sees it?').click();
  await expect(page.locator('details', { hasText: 'What is sent, and who sees it?' })).toContainText(/provider/i);
});

test('AI: connect a provider, see that it works, and the key is never shown again', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.getByText('AI is off.')).toBeVisible();

  await connectFakeAi(page);
  await expect(page.locator('.toast', { hasText: 'AI settings saved' })).toBeVisible();
  await expect(page.getByText('Using Other (OpenAI-compatible) (fake-model), key ending in 1234.')).toBeVisible();
  await expect(page.getByLabel('API key')).toHaveValue('');
  await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', 'Saved, ending in 1234');
  await expectAccessible(page, 'Settings with AI connected');

  // The full key is stored encrypted and never sent back to the browser.
  const response = await page.request.get('/api/settings');
  expect(await response.text()).not.toContain('sk-test-key-1234');

  // The key leaves the server only toward the provider the owner chose.
  await fakeAi.reset();
  await page.getByRole('button', { name: 'Test the current setup' }).click();
  await expect(page.locator('.test-result')).toContainText('Works.');

  // Removing it turns the AI off again; then it is connected for the tests that follow.
  await page.getByRole('button', { name: 'Remove the saved setup and key' }).click();
  await expect(page.getByText('AI is off.')).toBeVisible();
  await connectFakeAi(page);
});

test('the connect-your-phone section is there, and the account section offers a password change', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Connect your phone' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Change password' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your data' })).toBeVisible();
});
