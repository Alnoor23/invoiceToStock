// The app served from a folder (the public demo lives at /demo/<name>/), plus the security headers.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig, normalizeBasePath } from '../src/config.js';
import { client, createTestContext, TEST_DB_URL, type TestContext } from './helpers.js';

const describeDb = TEST_DB_URL ? describe : describe.skip;
const BASE = '/demo/shop';

const env = { DATABASE_URL: 'postgres://u:p@h/db' };

describe('BASE_PATH setting', () => {
  it.each([
    ['/demo/shop', '/demo/shop'],
    ['/demo/shop/', '/demo/shop'],
    ['/', ''],
    ['/a', '/a'],
    ['/demo/my-shop_1.2~x', '/demo/my-shop_1.2~x'],
  ])('reads %j as %j', (text, expected) => {
    expect(normalizeBasePath(text)).toBe(expected);
    expect(loadConfig({ ...env, BASE_PATH: text }).BASE_PATH).toBe(expected);
  });

  it.each(['demo', '//demo', '/demo//shop', '/demo/../etc', '/./demo', '/demo shop', '/demo?x=1', '/demo#a', '/démo', '/demo\\shop', '/%2e%2e'])(
    'refuses %j',
    (text) => {
      expect(normalizeBasePath(text)).toBeNull();
      expect(() => loadConfig({ ...env, BASE_PATH: text })).toThrow(/BASE_PATH/);
    },
  );

  it('is the root unless something says otherwise', () => {
    expect(loadConfig(env).BASE_PATH).toBe('');
    expect(loadConfig({ ...env, BASE_PATH: '' }).BASE_PATH).toBe('');
  });

  it('follows the path of PUBLIC_URL when BASE_PATH is not set', () => {
    expect(loadConfig({ ...env, PUBLIC_URL: 'https://alnoor.bladd.dev/demo/shop/' }).BASE_PATH).toBe('/demo/shop');
    expect(loadConfig({ ...env, PUBLIC_URL: 'https://stock.example.com' }).BASE_PATH).toBe('');
    expect(loadConfig({ ...env, PUBLIC_URL: 'https://stock.example.com/' }).BASE_PATH).toBe('');
  });

  it('lets BASE_PATH win over PUBLIC_URL, for a proxy that maps folders', () => {
    expect(loadConfig({ ...env, PUBLIC_URL: 'https://example.com/x', BASE_PATH: '/' }).BASE_PATH).toBe('');
    expect(loadConfig({ ...env, PUBLIC_URL: 'https://example.com', BASE_PATH: '/stock' }).BASE_PATH).toBe('/stock');
  });

  it('explains a PUBLIC_URL path it cannot use', () => {
    expect(() => loadConfig({ ...env, PUBLIC_URL: 'https://example.com/my%20shop' })).toThrow(/PUBLIC_URL: its path may only use/);
  });
});

describeDb('served from a folder', () => {
  let ctx: TestContext;
  let webDir: string;

  beforeAll(async () => {
    webDir = mkdtempSync(path.join(os.tmpdir(), 'its-web-'));
    mkdirSync(path.join(webDir, 'assets'));
    writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>Invoice to Stock</title><div id="root"></div>');
    writeFileSync(path.join(webDir, 'assets', 'app-abc123.js'), 'console.log(1)');
    ctx = await createTestContext(
      { PUBLIC_URL: `https://alnoor.bladd.dev${BASE}/`, DEMO_MODE: 'true', DEMO_STARTS_PER_HOUR: '1000' },
      null,
      null,
      webDir,
    );
  });
  afterAll(async () => {
    await ctx?.close();
    rmSync(webDir, { recursive: true, force: true });
  });

  const get = (url: string) => ctx.app.inject({ method: 'GET', url });

  it('sends "/demo/shop" to "/demo/shop/" so the page can use relative links', async () => {
    const response = await get(BASE);
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(`${BASE}/`);
  });

  it('keeps the query string when it adds the slash', async () => {
    expect((await get(`${BASE}?lang=pt`)).headers.location).toBe(`${BASE}/?lang=pt`);
  });

  it('serves the page without caching, and the fingerprinted files for a year', async () => {
    const page = await get(`${BASE}/`);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Invoice to Stock');
    expect(page.headers['cache-control']).toBe('no-cache');

    const script = await get(`${BASE}/assets/app-abc123.js`);
    expect(script.statusCode).toBe(200);
    expect(script.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('answers the API inside the folder only', async () => {
    expect((await get(`${BASE}/api/session`)).statusCode).toBe(200);
    expect((await get(`${BASE}/api/config`)).json()).toMatchObject({ demoMode: true });
    for (const url of ['/api/session', '/api/config', '/', '/assets/app-abc123.js', '/other/']) {
      const response = await get(url);
      expect(response.statusCode, url).toBe(404);
      expect(response.json().error, url).toBe('not_found');
    }
  });

  it('still answers the health check at the root, for platforms that do not know the folder', async () => {
    expect((await get('/api/health')).json().status).toBe('ok');
    expect((await get(`${BASE}/api/health`)).json().status).toBe('ok');
  });

  it('gives JSON, not the page, for an unknown API route inside the folder', async () => {
    const response = await get(`${BASE}/api/nope`);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: 'not_found' });
  });

  it('never caches API answers', async () => {
    expect((await get(`${BASE}/api/session`)).headers['cache-control']).toBe('no-store');
    expect((await get(`${BASE}/api/health`)).statusCode).toBe(200);
  });

  it('keeps the sign-in cookie inside the folder', async () => {
    const start = await ctx.app.inject({
      method: 'POST',
      url: `${BASE}/api/demo/start`,
      headers: { origin: 'https://alnoor.bladd.dev' },
    });
    expect(start.statusCode).toBe(201);
    const cookie = start.cookies.find((c) => c.name === 'its_session')!;
    expect(cookie.path).toBe(BASE);
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.secure).toBe(true);
    expect(cookie.sameSite).toBe('Lax');

    const api = client(ctx.app, `its_session=${cookie.value}`);
    expect((await api.get(`${BASE}/api/settings`)).statusCode).toBe(200);

    const logout = await ctx.app.inject({
      method: 'POST',
      url: `${BASE}/api/auth/logout`,
      headers: { origin: 'https://alnoor.bladd.dev', cookie: `its_session=${cookie.value}` },
    });
    expect(logout.cookies.find((c) => c.name === 'its_session')?.path).toBe(BASE);
  });

  it('still refuses a state-changing request from another site', async () => {
    const response = await ctx.app.inject({
      method: 'POST',
      url: `${BASE}/api/demo/start`,
      headers: { origin: 'https://evil.example' },
    });
    expect(response.statusCode).toBe(403);
  });
});

describeDb('security headers', () => {
  let secure: TestContext;
  let plain: TestContext;
  beforeAll(async () => {
    secure = await createTestContext({ PUBLIC_URL: 'https://stock.example.com' });
    plain = await createTestContext({});
  });
  afterAll(async () => {
    await secure?.close();
    await plain?.close();
  });

  const csp = async (ctx: TestContext) =>
    String((await ctx.app.inject({ method: 'GET', url: '/api/health' })).headers['content-security-policy']);

  it('is strict: only the app itself may run scripts and styles, and nobody may frame it', async () => {
    const policy = await csp(plain);
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(policy).toContain("script-src-attr 'none'");
    expect(policy).toContain("style-src 'self';");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy).not.toContain("'unsafe-inline'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).not.toMatch(/https?:/);
  });

  it('does not force https when the app is opened over plain http on the home network', async () => {
    // With "upgrade-insecure-requests" a browser loads the page's files over https, and the page stays blank.
    const response = await plain.app.inject({ method: 'GET', url: '/api/health' });
    expect(await csp(plain)).not.toContain('upgrade-insecure-requests');
    expect(response.headers['strict-transport-security']).toBeUndefined();
    // Browsers only honour these on a trusted address, and print a warning when they are sent anyway.
    expect(response.headers['cross-origin-opener-policy']).toBeUndefined();
    expect(response.headers['origin-agent-cluster']).toBeUndefined();
  });

  it('forces https once the app is known to be served over https', async () => {
    const response = await secure.app.inject({ method: 'GET', url: '/api/health' });
    expect(await csp(secure)).toContain('upgrade-insecure-requests');
    expect(response.headers['strict-transport-security']).toBe('max-age=15552000');
    expect(response.headers['cross-origin-opener-policy']).toBe('same-origin');
  });

  it('allows the camera for the app itself and nothing else', async () => {
    const response = await plain.app.inject({ method: 'GET', url: '/api/health' });
    expect(response.headers['permissions-policy']).toBe('camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
  });

  it('adds the usual protective headers', async () => {
    const response = await plain.app.inject({ method: 'GET', url: '/api/health' });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['referrer-policy']).toBeDefined();
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
