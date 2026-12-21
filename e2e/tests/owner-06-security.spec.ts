import { request as playwrightRequest } from '@playwright/test';
import { OWNER, expect, test } from '../support/test';

const ORIGIN = 'http://127.0.0.1:4301';

test('pages carry strict security headers, and API answers are never cached', async ({ request }) => {
  const page = await request.get(`${ORIGIN}/`);
  const headers = page.headers();
  const csp = headers['content-security-policy'] ?? '';
  expect(csp).toContain("default-src 'self'");
  // Only the app's own origin may frame it (the portfolio page that shows the demo is on the same origin).
  expect(csp).toMatch(/frame-ancestors 'self'(;|$)/);
  expect(csp).toContain("object-src 'none'");
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBeTruthy();
  expect(headers['permissions-policy']).toContain('camera=(self)');
  expect(headers['permissions-policy']).toContain('microphone=()');

  const api = await request.get(`${ORIGIN}/api/stock`);
  expect(api.headers()['cache-control']).toContain('no-store');
});

test('the session cookie cannot be read by scripts, and is not sent along with other sites’ requests', async ({ context, page }) => {
  await page.goto('/#/stock');
  const cookie = (await context.cookies()).find((c) => c.name === 'its_session');
  expect(cookie, 'the session cookie').toBeDefined();
  expect(cookie!.httpOnly).toBe(true);
  expect(['Lax', 'Strict']).toContain(cookie!.sameSite);
  expect(await page.evaluate(() => document.cookie)).not.toContain('its_session');
});

test('requests that change data are refused when they come from another website', async ({ request }) => {
  const body = { name: 'Should not exist', unit: 'unit' };
  const foreign = await request.post(`${ORIGIN}/api/products`, { data: body, headers: { origin: 'https://evil.example' } });
  expect(foreign.status()).toBe(403);
  const own = await request.post(`${ORIGIN}/api/products`, { data: body, headers: { origin: ORIGIN } });
  expect(own.status()).toBe(201);
  await request.delete(`${ORIGIN}/api/products/${(await own.json()).id}`, { headers: { origin: ORIGIN } });
});

test('nothing is available without signing in', async () => {
  // An empty storage state, so this really is a visitor with no cookies (the project's signed-in state is otherwise inherited).
  const anonymous = await playwrightRequest.newContext({ baseURL: ORIGIN, storageState: { cookies: [], origins: [] } });
  for (const path of ['/api/stock', '/api/products', '/api/suppliers', '/api/settings', '/api/insights', '/api/invoices', '/api/export/stock.csv', '/api/export/movements.csv']) {
    expect((await anonymous.get(path)).status(), `GET ${path}`).toBe(401);
  }
  expect((await anonymous.post('/api/insights/summary', { data: {}, headers: { origin: ORIGIN } })).status()).toBe(401);
  // The setup screen is gone for good once there is an owner, so nobody can take the shop over.
  const session = await (await anonymous.get('/api/session')).json();
  expect(session.state).toBe('login_required');
  expect(JSON.stringify(session)).not.toContain(OWNER.email);
  await anonymous.dispose();
});

test('files that hold secrets or live outside the web folder are not served', async ({ request }) => {
  for (const path of ['/secret.key', '/.env', '/package.json', '/apps/api/src/server.ts', '/..%2f..%2fetc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/assets/../../package.json']) {
    const response = await request.get(`${ORIGIN}${path}`, { maxRedirects: 0 });
    const text = await response.text();
    expect(text, `GET ${path}`).not.toMatch(/root:x:|"workspaces"|DATABASE_URL|BEGIN (RSA|PRIVATE)/);
    // Unknown paths answer with the app (so that deep links work), never with a file from the server.
    expect(response.headers()['content-type'] ?? '').toMatch(/html|json/);
  }
});

test('exported spreadsheets cannot run formulas, and the product name is stored as typed', async ({ request }) => {
  const name = '=HYPERLINK("http://evil.example","click")';
  const created = await request.post(`${ORIGIN}/api/products`, { data: { name, unit: 'unit' }, headers: { origin: ORIGIN } });
  expect(created.status()).toBe(201);
  const id = (await created.json()).id as string;
  try {
    for (const file of ['products', 'stock']) {
      const csv = await (await request.get(`${ORIGIN}/api/export/${file}.csv`)).text();
      expect(csv, file).toContain(`'=HYPERLINK`);
      expect(csv, file).not.toMatch(/(^|[;,\n])"?=HYPERLINK/);
    }
    const products = await (await request.get(`${ORIGIN}/api/products?q=HYPERLINK`)).json();
    expect(products.items[0].name).toBe(name);
  } finally {
    await request.delete(`${ORIGIN}/api/products/${id}`, { headers: { origin: ORIGIN } });
  }
});

test('script in a product name is shown as text, not run', async ({ page, request }) => {
  const name = '<img src=x onerror="window.__pwned=1"> Atum';
  const created = await request.post(`${ORIGIN}/api/products`, { data: { name, unit: 'unit' }, headers: { origin: ORIGIN } });
  const id = (await created.json()).id as string;
  try {
    await page.goto('/#/products');
    await expect(page.getByRole('row', { name: /Atum/ })).toContainText('<img src=x');
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(await page.locator('.table img').count()).toBe(0);
  } finally {
    await request.delete(`${ORIGIN}/api/products/${id}`, { headers: { origin: ORIGIN } });
  }
});
