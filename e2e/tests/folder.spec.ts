import { expect, expectAccessible, test } from '../support/test';

// The demo as it will run on the portfolio: served from a folder (/demo/invoice-to-stock/) of a bigger site.

const FOLDER = '/demo/invoice-to-stock/';

test('everything the page loads and asks for stays inside its folder', async ({ page, context }) => {
  const outside: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === new URL(page.url() === 'about:blank' ? 'http://127.0.0.1:4303' : page.url()).origin && !url.pathname.startsWith(FOLDER)) outside.push(url.pathname);
  });

  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'A stock book for a small shop', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Open the demo shop' }).click();
  await expect(page.getByRole('heading', { name: 'Stock', level: 1 })).toBeVisible();
  await expect(page.getByRole('row', { name: /Leite meio-gordo/ })).toBeVisible();

  // The sample pictures come through the folder too.
  await page.getByRole('link', { name: 'Scan', exact: true }).click();
  const pictures = page.locator('.sample img');
  await expect(pictures).toHaveCount(3);
  await expect.poll(() => pictures.evaluateAll((images) => images.every((img) => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);

  await page.getByRole('button', { name: 'Open this invoice (A clean delivery)' }).click();
  await expect(page.getByRole('heading', { name: 'Check the invoice', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.page-picture img, .desk img').first()).toBeVisible();
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await expect(page.locator('.toast', { hasText: 'Added 5 lines to stock.' })).toBeVisible();
  await expectAccessible(page, 'the demo inside a folder');

  expect(outside, 'Requests that left the folder').toEqual([]);

  // The session cookie belongs to the folder only, so it never reaches the rest of the website.
  const cookies = await context.cookies();
  const session = cookies.find((cookie) => cookie.name === 'its_session');
  expect(session?.path).toBe(FOLDER.slice(0, -1));
  expect(session?.httpOnly).toBe(true);
});

test('a page reloaded on a deep link comes back, and nothing is served outside the folder', async ({ page, request }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Open the demo shop' }).click();
  await page.getByRole('link', { name: 'Insights' }).click();
  await expect(page.getByRole('heading', { name: 'Insights', level: 1 })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Insights', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/demo\/invoice-to-stock\/#\/insights$/);

  // Only the folder is the app. (The health check also answers at the root on purpose, for Docker and hosting platforms.)
  const origin = new URL(page.url()).origin;
  for (const path of ['/', '/api/stock', '/assets/', '/index.html']) {
    expect((await request.get(`${origin}${path}`)).status(), `GET ${path}`).toBe(404);
  }
  expect((await request.get(`${origin}${FOLDER}api/health`)).status()).toBe(200);
});
