// Demo sandboxes: creation, seeding, limits, expiry and clean-up. Needs TEST_DATABASE_URL.
import { isValidGtin } from '@invoice-to-stock/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteExpiredDemoWorkspaces } from '../src/db.js';
import { DEMO_PRODUCTS, DEMO_SUPPLIERS } from '../src/demo/seed.js';
import { client, createTestContext, sessionCookie, TEST_DB_URL, type TestContext } from './helpers.js';

const describeDb = TEST_DB_URL ? describe : describe.skip;
const DEMO_ENV = { DEMO_MODE: 'true', DEMO_STARTS_PER_HOUR: '1000' };

async function counts(ctx: TestContext, workspaceId: string) {
  const one = async (table: string) =>
    (await ctx.pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE workspace_id = $1`, [workspaceId])).rows[0].n as number;
  return {
    products: await one('products'),
    suppliers: await one('suppliers'),
    movements: await one('stock_movements'),
  };
}

describeDb('demo sandbox', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext(DEMO_ENV);
  });
  afterAll(async () => ctx?.close());

  it('creates a seeded, expiring sandbox and signs the visitor in', async () => {
    const before = Date.now();
    const response = await client(ctx.app).post('/api/demo/start');
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body).toMatchObject({
      state: 'authenticated',
      user: { email: null, role: 'demo' },
      workspace: { kind: 'demo' },
    });
    const expiresAt = Date.parse(body.workspace.expiresAt);
    const ttl = ctx.config.DEMO_TTL_MINUTES * 60_000;
    expect(expiresAt).toBeGreaterThanOrEqual(before + ttl - 1_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + ttl + 1_000);

    const cookie = response.cookies.find((c) => c.name === 'its_session')!;
    expect(cookie.httpOnly).toBe(true);
    // Cookie dates only have whole-second precision.
    expect(Math.abs(cookie.expires!.getTime() - expiresAt)).toBeLessThan(1_000);

    const seeded = await counts(ctx, body.workspace.id);
    expect(seeded.products).toBe(DEMO_PRODUCTS.length);
    expect(seeded.suppliers).toBe(DEMO_SUPPLIERS.length);
    expect(seeded.movements).toBeGreaterThan(DEMO_PRODUCTS.length * 5);
  });

  it('has no password or email on the demo user and ends its session with the sandbox', async () => {
    const response = await client(ctx.app).post('/api/demo/start');
    const workspaceId = response.json().workspace.id as string;
    const user = await ctx.pool.query('SELECT email, password_hash, role FROM users WHERE workspace_id = $1', [workspaceId]);
    expect(user.rows).toEqual([{ email: null, password_hash: null, role: 'demo' }]);
    const times = await ctx.pool.query(
      `SELECT (s.expires_at = w.expires_at) AS same
         FROM sessions s JOIN users u ON u.id = s.user_id JOIN workspaces w ON w.id = u.workspace_id
        WHERE w.id = $1`,
      [workspaceId],
    );
    expect(times.rows).toEqual([{ same: true }]);
  });

  it('seeds fictional products with valid in-store barcodes and a realistic stock picture', async () => {
    const response = await client(ctx.app).post('/api/demo/start');
    const workspaceId = response.json().workspace.id as string;

    const products = await ctx.pool.query<{ ean: string; name: string }>('SELECT ean, name FROM products WHERE workspace_id = $1', [workspaceId]);
    for (const { ean } of products.rows) {
      expect(isValidGtin(ean)).toBe(true);
      expect(ean.startsWith('20')).toBe(true); // GS1 in-store range: never a real product
    }
    expect(new Set(products.rows.map((p) => p.ean)).size).toBe(products.rows.length);

    const suppliers = await ctx.pool.query<{ tax_id: string | null }>('SELECT tax_id FROM suppliers WHERE workspace_id = $1', [workspaceId]);
    expect(suppliers.rows.every((s) => s.tax_id === null)).toBe(true);

    // The stock computed from the ledger matches what the seed data says it should be.
    const stock = await ctx.pool.query<{ name: string; quantity: string; min_stock: string }>(
      'SELECT name, quantity, min_stock FROM product_stock WHERE workspace_id = $1',
      [workspaceId],
    );
    const byName = new Map(stock.rows.map((r) => [r.name, Number(r.quantity)]));
    for (const product of DEMO_PRODUCTS) expect(byName.get(product.name)).toBeCloseTo(product.stock, 3);

    const low = stock.rows.filter((r) => Number(r.quantity) <= Number(r.min_stock));
    expect(low.length).toBeGreaterThanOrEqual(3);
    expect(low.length).toBeLessThan(stock.rows.length / 2);
    expect(Math.min(...stock.rows.map((r) => Number(r.quantity)))).toBeGreaterThanOrEqual(0);
  });

  it('gives every visitor a separate sandbox', async () => {
    const a = (await client(ctx.app).post('/api/demo/start')).json().workspace.id as string;
    const b = (await client(ctx.app).post('/api/demo/start')).json().workspace.id as string;
    expect(a).not.toBe(b);
    const productsA = await ctx.pool.query('SELECT id FROM products WHERE workspace_id = $1', [a]);
    const productsB = await ctx.pool.query('SELECT id FROM products WHERE workspace_id = $1', [b]);
    const idsA = new Set(productsA.rows.map((r) => r.id));
    expect(productsB.rows.some((r) => idsA.has(r.id))).toBe(false);
  });

  it('does not create a second sandbox for someone who already has one', async () => {
    const first = await client(ctx.app).post('/api/demo/start');
    const cookie = sessionCookie(first)!;
    const total = async () => (await ctx.pool.query(`SELECT count(*)::int AS n FROM workspaces WHERE kind = 'demo'`)).rows[0].n as number;
    const before = await total();
    const again = await client(ctx.app, cookie).post('/api/demo/start');
    expect(again.statusCode).toBe(200);
    expect(again.json().workspace.id).toBe(first.json().workspace.id);
    expect(await total()).toBe(before);
  });

  it('is not an owner: demo visitors cannot change a password', async () => {
    const cookie = sessionCookie(await client(ctx.app).post('/api/demo/start'))!;
    const response = await client(ctx.app, cookie).post('/api/auth/change-password', {
      currentPassword: 'whatever it is',
      newPassword: 'another long password',
    });
    expect(response.statusCode).toBe(403);
  });

  it('removes the whole sandbox when the visitor signs out', async () => {
    const start = await client(ctx.app).post('/api/demo/start');
    const workspaceId = start.json().workspace.id as string;
    const cookie = sessionCookie(start)!;
    expect((await counts(ctx, workspaceId)).movements).toBeGreaterThan(0);

    expect((await client(ctx.app, cookie).post('/api/auth/logout')).statusCode).toBe(204);
    expect(await counts(ctx, workspaceId)).toEqual({ products: 0, suppliers: 0, movements: 0 });
    expect((await client(ctx.app, cookie).get('/api/session')).json()).toEqual({ state: 'demo_available' });
  });

  it('stops accepting an expired sandbox and deletes it, ledger included', async () => {
    const start = await client(ctx.app).post('/api/demo/start');
    const workspaceId = start.json().workspace.id as string;
    const cookie = sessionCookie(start)!;
    await ctx.pool.query(`UPDATE workspaces SET expires_at = now() - interval '1 minute' WHERE id = $1`, [workspaceId]);

    expect((await client(ctx.app, cookie).get('/api/session')).json()).toEqual({ state: 'demo_available' });
    expect((await deleteExpiredDemoWorkspaces(ctx.pool))).toBeGreaterThanOrEqual(1);
    expect(await counts(ctx, workspaceId)).toEqual({ products: 0, suppliers: 0, movements: 0 });
    const left = await ctx.pool.query('SELECT (SELECT count(*) FROM users WHERE workspace_id = $1)::int AS users, (SELECT count(*) FROM audit_log WHERE workspace_id = $1)::int AS audit', [workspaceId]);
    expect(left.rows[0]).toEqual({ users: 0, audit: 0 });
  });
});

describeDb('demo sandbox limits', () => {
  it('is switched off outside demo mode', async () => {
    const ctx = await createTestContext();
    try {
      expect((await client(ctx.app).post('/api/demo/start')).statusCode).toBe(404);
    } finally {
      await ctx.close();
    }
  });

  it('limits how many sandboxes one address can start per hour', async () => {
    const ctx = await createTestContext({ DEMO_MODE: 'true', DEMO_STARTS_PER_HOUR: '2' });
    try {
      const api = client(ctx.app);
      const codes = [];
      for (let i = 0; i < 3; i++) codes.push((await api.post('/api/demo/start')).statusCode);
      expect(codes).toEqual([201, 201, 429]);
    } finally {
      await ctx.close();
    }
  });

  it('stops at the global sandbox limit, even when requests arrive together', async () => {
    const ctx = await createTestContext({ ...DEMO_ENV, DEMO_MAX_WORKSPACES: '3' });
    try {
      const api = client(ctx.app);
      const results = await Promise.all(Array.from({ length: 6 }, () => api.post('/api/demo/start')));
      const codes = results.map((r) => r.statusCode).sort();
      expect(codes).toEqual([201, 201, 201, 503, 503, 503]);
      expect(results.find((r) => r.statusCode === 503)!.json().error).toBe('demo_full');
      expect((await ctx.pool.query(`SELECT count(*)::int AS n FROM workspaces WHERE kind = 'demo'`)).rows[0].n).toBe(3);
    } finally {
      await ctx.close();
    }
  });

  it('frees space by clearing expired sandboxes before it refuses a newcomer', async () => {
    const ctx = await createTestContext({ ...DEMO_ENV, DEMO_MAX_WORKSPACES: '1' });
    try {
      const api = client(ctx.app);
      const first = await api.post('/api/demo/start');
      expect(first.statusCode).toBe(201);
      expect((await api.post('/api/demo/start')).statusCode).toBe(503);

      await ctx.pool.query(`UPDATE workspaces SET expires_at = now() - interval '1 second'`);
      const second = await api.post('/api/demo/start');
      expect(second.statusCode).toBe(201);
      expect(second.json().workspace.id).not.toBe(first.json().workspace.id);
    } finally {
      await ctx.close();
    }
  });
});
