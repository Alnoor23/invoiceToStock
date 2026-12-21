// Suppliers, products and stock through the HTTP API, including tenant isolation. Needs TEST_DATABASE_URL.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createOwner, createTestContext, sessionCookie, signIn, TEST_DB_URL, type TestContext } from './helpers.js';

const describeDb = TEST_DB_URL ? describe : describe.skip;
const PASSWORD = 'correct horse battery';

// Valid barcodes (check digits verified in the shared package tests).
const EAN_A = '4006381333931';
const EAN_B = '5901234123457';

async function newOwner(ctx: TestContext, email: string) {
  const { workspaceId } = await createOwner(ctx, { email, password: PASSWORD });
  const api = client(ctx.app, await signIn(ctx, email, PASSWORD));
  return { workspaceId, api };
}
type Api = Awaited<ReturnType<typeof newOwner>>['api'];

async function addProduct(api: Api, body: Record<string, unknown> = {}) {
  const response = await api.post('/api/products', { name: `Product ${randomUUID().slice(0, 8)}`, ...body });
  expect(response.statusCode).toBe(201);
  return response.json() as { id: string; name: string; ean: string | null; unit: string; minStock: number | null; archived: boolean };
}

async function move(api: Api, productId: string, quantityDelta: number, reason = 'adjustment', note?: string) {
  return api.post('/api/stock/movements', { productId, quantityDelta, reason, ...(note ? { note } : {}) });
}

describeDb('data API requires a signed-in user', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(async () => ctx?.close());

  const id = randomUUID();
  it.each([
    ['GET', '/api/suppliers'],
    ['POST', '/api/suppliers'],
    ['PATCH', `/api/suppliers/${id}`],
    ['DELETE', `/api/suppliers/${id}`],
    ['GET', '/api/products'],
    ['POST', '/api/products'],
    ['PATCH', `/api/products/${id}`],
    ['DELETE', `/api/products/${id}`],
    ['GET', `/api/products/${id}/movements`],
    ['GET', '/api/stock'],
    ['POST', '/api/stock/movements'],
    ['POST', '/api/stock/stocktake'],
  ])('%s %s answers 401', async (method, url) => {
    const response = await ctx.app.inject({ method: method as 'GET', url, payload: method === 'GET' || method === 'DELETE' ? undefined : {} });
    expect(response.statusCode).toBe(401);
    expect(response.json().error).toBe('unauthenticated');
  });
});

describeDb('suppliers', () => {
  let ctx: TestContext;
  let api: Api;
  let workspaceId: string;
  beforeAll(async () => {
    ctx = await createTestContext();
    ({ api, workspaceId } = await newOwner(ctx, 'owner@example.com'));
  });
  afterAll(async () => ctx?.close());

  it('creates, trims and lists suppliers alphabetically', async () => {
    const created = await api.post('/api/suppliers', { name: '  Zeta Foods ', taxId: '' });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ name: 'Zeta Foods', taxId: null });
    await api.post('/api/suppliers', { name: 'alfa Bebidas', taxId: '500000001' });
    await api.post('/api/suppliers', { name: 'Mercado Central' });

    const list = (await api.get('/api/suppliers')).json();
    expect(list.items.map((s: { name: string }) => s.name)).toEqual(['alfa Bebidas', 'Mercado Central', 'Zeta Foods']);
    expect(list.total).toBe(3);

    const page = (await api.get('/api/suppliers?limit=1&offset=1')).json();
    expect(page.items.map((s: { name: string }) => s.name)).toEqual(['Mercado Central']);
    expect(page.total).toBe(3);
  });

  it('searches by name or tax number, ignoring case and accents', async () => {
    await api.post('/api/suppliers', { name: 'Padaria São José' });
    const byName = (await api.get('/api/suppliers?search=SAO%20jose')).json();
    expect(byName.items.map((s: { name: string }) => s.name)).toEqual(['Padaria São José']);
    const byTax = (await api.get('/api/suppliers?search=5000000')).json();
    expect(byTax.items.map((s: { name: string }) => s.name)).toEqual(['alfa Bebidas']);
  });

  it('explains what is wrong with a supplier', async () => {
    const response = await api.post('/api/suppliers', { name: '   ' });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'validation_error', fields: { name: expect.any(String) } });
    expect((await api.get('/api/suppliers?limit=1000')).statusCode).toBe(400);
  });

  it('refuses a second supplier with the same tax number', async () => {
    const response = await api.post('/api/suppliers', { name: 'Another', taxId: '500000001' });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: 'duplicate', fields: { taxId: expect.any(String) } });
  });

  it('updates only the fields that were sent', async () => {
    const supplier = (await api.post('/api/suppliers', { name: 'Old name', taxId: '500000002' })).json();
    const renamed = await api.patch(`/api/suppliers/${supplier.id}`, { name: 'New name' });
    expect(renamed.json()).toMatchObject({ name: 'New name', taxId: '500000002' });
    const cleared = await api.patch(`/api/suppliers/${supplier.id}`, { taxId: null });
    expect(cleared.json()).toMatchObject({ name: 'New name', taxId: null });
    expect((await api.patch(`/api/suppliers/${supplier.id}`, {})).statusCode).toBe(400);
    const clash = await api.patch(`/api/suppliers/${supplier.id}`, { taxId: '500000001' });
    expect(clash.statusCode).toBe(409);
  });

  it('deletes a supplier once, then reports it missing; odd ids are just "not found"', async () => {
    const supplier = (await api.post('/api/suppliers', { name: 'Temporary' })).json();
    expect((await api.delete(`/api/suppliers/${supplier.id}`)).statusCode).toBe(204);
    expect((await api.delete(`/api/suppliers/${supplier.id}`)).statusCode).toBe(404);
    expect((await api.patch(`/api/suppliers/${supplier.id}`, { name: 'x' })).statusCode).toBe(404);
    expect((await api.delete('/api/suppliers/not-a-uuid')).statusCode).toBe(404);
    expect((await api.patch('/api/suppliers/1%27%20OR%201=1', { name: 'x' })).statusCode).toBe(404);
  });

  it('writes an audit entry for each change, naming who did it', async () => {
    const { rows } = await ctx.pool.query(
      `SELECT action, actor FROM audit_log WHERE workspace_id = $1 AND entity = 'supplier' ORDER BY id`,
      [workspaceId],
    );
    const actions = rows.map((r) => r.action);
    expect(actions).toContain('supplier.created');
    expect(actions).toContain('supplier.updated');
    expect(actions).toContain('supplier.deleted');
    expect(rows.every((r) => r.actor === 'owner@example.com')).toBe(true);
  });
});

describeDb('products', () => {
  let ctx: TestContext;
  let api: Api;
  beforeAll(async () => {
    ctx = await createTestContext();
    ({ api } = await newOwner(ctx, 'owner@example.com'));
  });
  afterAll(async () => ctx?.close());

  it('creates a product with sensible defaults', async () => {
    const product = await addProduct(api, { name: '  Leite meio-gordo 1 L ', ean: '', minStock: 6 });
    expect(product).toMatchObject({ name: 'Leite meio-gordo 1 L', ean: null, unit: 'unit', minStock: 6, archived: false });
  });

  it('checks the barcode and refuses duplicates', async () => {
    const bad = await api.post('/api/products', { name: 'Bad barcode', ean: '4006381333932' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().fields).toHaveProperty('ean');

    await addProduct(api, { name: 'Chocolate', ean: EAN_A });
    const duplicate = await api.post('/api/products', { name: 'Another chocolate', ean: EAN_A });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ error: 'duplicate', fields: { ean: expect.any(String) } });
  });

  it('rejects a negative minimum stock and a missing name together', async () => {
    const response = await api.post('/api/products', { name: '', minStock: -1 });
    expect(response.statusCode).toBe(400);
    expect(Object.keys(response.json().fields).sort()).toEqual(['minStock', 'name']);
  });

  it('searches names and barcodes, ignoring accents and case, and treats % and _ literally', async () => {
    await addProduct(api, { name: 'Pão de forma' });
    await addProduct(api, { name: 'Desconto 50% promo' });
    await addProduct(api, { name: 'Caixa_grande' });
    const names = async (query: string) =>
      ((await api.get(`/api/products?search=${encodeURIComponent(query)}`)).json().items as { name: string }[]).map((p) => p.name);

    expect(await names('PAO')).toEqual(['Pão de forma']);
    expect(await names('chocolate')).toEqual(['Chocolate']);
    expect(await names(EAN_A.slice(0, 6))).toEqual(['Chocolate']);
    expect(await names('50%')).toEqual(['Desconto 50% promo']);
    expect(await names('%')).toEqual(['Desconto 50% promo']); // not "everything"
    expect(await names('a_g')).toEqual(['Caixa_grande']); // "_" is not a wildcard
    expect(await names("'; DROP TABLE products; --")).toEqual([]);
    expect(((await api.get('/api/products')).json().items as unknown[]).length).toBeGreaterThan(4);
  });

  it('updates fields, and archiving hides a product until asked for', async () => {
    const product = await addProduct(api, { name: 'Café', unit: 'unit' });
    const updated = await api.patch(`/api/products/${product.id}`, { name: 'Café moído', unit: 'kg', minStock: null, ean: EAN_B });
    expect(updated.json()).toMatchObject({ name: 'Café moído', unit: 'kg', minStock: null, ean: EAN_B });

    const archived = await api.patch(`/api/products/${product.id}`, { archived: true });
    expect(archived.json().archived).toBe(true);
    const visible = (await api.get('/api/products?search=Caf%C3%A9')).json();
    expect(visible.items).toEqual([]);
    const all = (await api.get('/api/products?search=Caf%C3%A9&includeArchived=true')).json();
    expect(all.items).toHaveLength(1);

    const restored = await api.patch(`/api/products/${product.id}`, { archived: false });
    expect(restored.json().archived).toBe(false);
    expect((await api.get('/api/products?search=Caf%C3%A9')).json().items).toHaveLength(1);
  });

  it('deletes a product that never had stock, but not one with history', async () => {
    const fresh = await addProduct(api);
    expect((await api.delete(`/api/products/${fresh.id}`)).statusCode).toBe(204);
    expect((await api.delete(`/api/products/${fresh.id}`)).statusCode).toBe(404);

    const used = await addProduct(api);
    expect((await move(api, used.id, 5)).statusCode).toBe(201);
    const refused = await api.delete(`/api/products/${used.id}`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toBe('has_history');
    expect((await api.get('/api/products?includeArchived=true&search=' + encodeURIComponent(used.name))).json().items).toHaveLength(1);
  });
});

describeDb('stock', () => {
  let ctx: TestContext;
  let api: Api;
  beforeAll(async () => {
    ctx = await createTestContext();
    ({ api } = await newOwner(ctx, 'owner@example.com'));
  });
  afterAll(async () => ctx?.close());

  const stockOf = async (productId: string) => {
    const { rows } = await ctx.pool.query(
      'SELECT COALESCE(SUM(quantity_delta), 0)::float8 AS q, count(*)::int AS n FROM stock_movements WHERE product_id = $1',
      [productId],
    );
    return rows[0] as { q: number; n: number };
  };

  it('starts at zero and follows the ledger', async () => {
    const product = await addProduct(api, { name: 'Arroz' });
    const first = (await api.get('/api/stock?search=Arroz')).json();
    expect(first.items).toEqual([
      { productId: product.id, name: 'Arroz', ean: null, unit: 'unit', quantity: 0, minStock: null, low: false, archived: false },
    ]);

    const received = await move(api, product.id, 24, 'adjustment', 'Opening stock');
    expect(received.statusCode).toBe(201);
    expect(received.json()).toEqual({ quantity: 24, delta: 24 });
    const sold = await move(api, product.id, -5, 'sale');
    expect(sold.json()).toEqual({ quantity: 19, delta: -5 });
    expect((await api.get('/api/stock?search=Arroz')).json().items[0].quantity).toBe(19);
  });

  it('adds decimals exactly', async () => {
    const product = await addProduct(api, { name: 'Bananas', unit: 'kg' });
    await move(api, product.id, 0.1);
    const result = await move(api, product.id, 0.2);
    expect(result.json().quantity).toBe(0.3); // not 0.30000000000000004
  });

  it('validates movements', async () => {
    const product = await addProduct(api);
    const fieldsOf = async (body: Record<string, unknown>) => {
      const response = await api.post('/api/stock/movements', { productId: product.id, reason: 'adjustment', quantityDelta: 1, ...body });
      expect(response.statusCode).toBe(400);
      return Object.keys(response.json().fields);
    };
    expect(await fieldsOf({ quantityDelta: 0 })).toEqual(['quantityDelta']);
    expect(await fieldsOf({ quantityDelta: 1.2345 })).toEqual(['quantityDelta']);
    expect(await fieldsOf({ quantityDelta: 'many' })).toEqual(['quantityDelta']);
    expect(await fieldsOf({ reason: 'sale', quantityDelta: 3 })).toEqual(['quantityDelta']); // a sale cannot add stock
    expect(await fieldsOf({ reason: 'expiry', quantityDelta: 3 })).toEqual(['quantityDelta']);
    expect(await fieldsOf({ reason: 'invoice' })).toEqual(['reason']); // reserved for posting invoices
    expect(await fieldsOf({ productId: 'nope' })).toEqual(['productId']);
    expect((await stockOf(product.id)).n).toBe(0);
  });

  it('answers 404 for a product that does not exist, and 409 for an archived one', async () => {
    expect((await move(api, randomUUID(), 1)).statusCode).toBe(404);
    const product = await addProduct(api);
    await api.patch(`/api/products/${product.id}`, { archived: true });
    const response = await move(api, product.id, 1);
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toBe('product_archived');
  });

  it('flags products at or below their minimum, and anything negative', async () => {
    const needsMore = await addProduct(api, { name: 'Low A', minStock: 5 });
    const fine = await addProduct(api, { name: 'Low B', minStock: 5 });
    const noMinimum = await addProduct(api, { name: 'Low C' });
    const oversold = await addProduct(api, { name: 'Low D' });
    await move(api, needsMore.id, 5);
    await move(api, fine.id, 6);
    await move(api, noMinimum.id, 1);
    await move(api, oversold.id, -2, 'sale'); // sold before it was recorded as received: allowed, but flagged

    const flagged = async (query = '') =>
      ((await api.get(`/api/stock?search=Low${query}`)).json() as { items: { name: string; low: boolean }[] }).items.map(
        (i) => `${i.name}:${i.low}`,
      );
    expect(await flagged()).toEqual(['Low A:true', 'Low B:false', 'Low C:false', 'Low D:true']);

    const onlyLow = (await api.get('/api/stock?lowOnly=true&search=Low')).json();
    expect(onlyLow.items.map((i: { name: string }) => i.name)).toEqual(['Low A', 'Low D']);
    expect(onlyLow.total).toBe(2);

    // lowCount ignores the search box, and archived products do not count.
    const unfiltered = (await api.get('/api/stock?search=zzz-nothing')).json();
    expect(unfiltered.items).toEqual([]);
    expect(unfiltered.lowCount).toBe(2);
    await api.patch(`/api/products/${needsMore.id}`, { archived: true });
    expect((await api.get('/api/stock?search=zzz-nothing')).json().lowCount).toBe(1);
  });

  it('counts the shelf: adds the difference, and nothing when the count matches', async () => {
    const product = await addProduct(api, { name: 'Counted' });
    await move(api, product.id, 12);

    const up = await api.post('/api/stock/stocktake', { productId: product.id, countedQuantity: 20, note: 'Found a box' });
    expect(up.statusCode).toBe(200);
    expect(up.json()).toEqual({ quantity: 20, delta: 8 });

    const same = await api.post('/api/stock/stocktake', { productId: product.id, countedQuantity: 20 });
    expect(same.json()).toEqual({ quantity: 20, delta: 0 });
    expect((await stockOf(product.id)).n).toBe(2); // no empty movement was added

    const down = await api.post('/api/stock/stocktake', { productId: product.id, countedQuantity: 0.3 });
    expect(down.json()).toEqual({ quantity: 0.3, delta: -19.7 });
    expect((await stockOf(product.id)).q).toBeCloseTo(0.3, 6);

    expect((await api.post('/api/stock/stocktake', { productId: product.id, countedQuantity: -1 })).statusCode).toBe(400);
    expect((await api.post('/api/stock/stocktake', { productId: randomUUID(), countedQuantity: 1 })).statusCode).toBe(404);
  });

  it('shows a product’s history newest first, with reasons and notes', async () => {
    const product = await addProduct(api, { name: 'History' });
    await move(api, product.id, 10, 'adjustment', 'Opening stock');
    await move(api, product.id, -2, 'sale');
    await move(api, product.id, -1, 'expiry', 'Past date');
    await api.post('/api/stock/stocktake', { productId: product.id, countedQuantity: 6 });

    const history = (await api.get(`/api/products/${product.id}/movements`)).json();
    expect(history.total).toBe(4);
    expect(history.items.map((m: { reason: string; quantityDelta: number }) => [m.reason, m.quantityDelta])).toEqual([
      ['stocktake', -1],
      ['expiry', -1],
      ['sale', -2],
      ['adjustment', 10],
    ]);
    expect(history.items[1]).toMatchObject({ note: 'Past date' });
    expect(typeof history.items[0].id).toBe('number');

    const page = (await api.get(`/api/products/${product.id}/movements?limit=2&offset=2`)).json();
    expect(page.items.map((m: { reason: string }) => m.reason)).toEqual(['sale', 'adjustment']);
    expect((await api.get(`/api/products/${randomUUID()}/movements`)).statusCode).toBe(404);
  });

  it('keeps the ledger correct when many requests arrive at once', async () => {
    const product = await addProduct(api, { name: 'Busy' });
    const results = await Promise.all(Array.from({ length: 15 }, () => move(api, product.id, 1)));
    expect(results.every((r) => r.statusCode === 201)).toBe(true);
    expect((await stockOf(product.id)).q).toBe(15);
    // Each request saw a different running total: no two reported the same level.
    const levels = results.map((r) => r.json().quantity as number).sort((a, b) => a - b);
    expect(levels).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
  });

  it('takes turns when two stocktakes of the same product race', async () => {
    const product = await addProduct(api, { name: 'Raced' });
    await move(api, product.id, 5);
    const [a, b] = await Promise.all([
      api.post('/api/stock/stocktake', { productId: product.id, countedQuantity: 10 }),
      api.post('/api/stock/stocktake', { productId: product.id, countedQuantity: 20 }),
    ]);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    const final = (await stockOf(product.id)).q;
    // Whichever count ran second wins, and each reports the difference from what it found.
    if (final === 20) {
      expect([a.json().delta, b.json().delta]).toEqual([5, 10]); // 10 counted first (5 -> 10), then 20 (10 -> 20)
    } else {
      expect(final).toBe(10);
      expect([a.json().delta, b.json().delta]).toEqual([-10, 15]); // 20 counted first (5 -> 20), then 10 (20 -> 10)
    }
  });

  it('records who changed stock in the audit log', async () => {
    const { rows } = await ctx.pool.query(
      `SELECT DISTINCT action FROM audit_log WHERE entity = 'product' AND action LIKE 'stock.%' ORDER BY action`,
    );
    expect(rows.map((r) => r.action)).toEqual(['stock.counted', 'stock.moved']);
  });
});

describeDb('one shop can never see or change another shop’s data', () => {
  let ctx: TestContext;
  let alice: Api;
  let bob: Api;
  let aliceProduct: { id: string };
  let aliceSupplier: { id: string };

  beforeAll(async () => {
    ctx = await createTestContext();
    ({ api: alice } = await newOwner(ctx, 'alice@example.com'));
    ({ api: bob } = await newOwner(ctx, 'bob@example.com'));
    aliceProduct = await addProduct(alice, { name: 'Alice secret', ean: EAN_A, minStock: 2 });
    aliceSupplier = (await alice.post('/api/suppliers', { name: 'Alice supplier', taxId: '500000009' })).json();
    await move(alice, aliceProduct.id, 10, 'adjustment', 'Alice note');
    await addProduct(bob, { name: 'Bob own' });
  });
  afterAll(async () => ctx?.close());

  it('lists only the caller’s own records', async () => {
    for (const path of ['/api/products', '/api/suppliers', '/api/stock']) {
      const aliceBody = (await alice.get(path)).json();
      const bobBody = (await bob.get(path)).json();
      expect(JSON.stringify(bobBody)).not.toContain('Alice');
      expect(aliceBody.total).toBeGreaterThanOrEqual(1);
    }
    expect((await bob.get('/api/stock')).json().items.map((i: { name: string }) => i.name)).toEqual(['Bob own']);
    // Searching for Alice's barcode or tax number finds nothing in Bob's shop.
    expect((await bob.get(`/api/products?search=${EAN_A}`)).json().items).toEqual([]);
    expect((await bob.get('/api/suppliers?search=500000009')).json().items).toEqual([]);
  });

  it('answers “not found” to changes aimed at someone else’s records, and changes nothing', async () => {
    expect((await bob.patch(`/api/products/${aliceProduct.id}`, { name: 'Hacked' })).statusCode).toBe(404);
    expect((await bob.delete(`/api/products/${aliceProduct.id}`)).statusCode).toBe(404);
    expect((await bob.patch(`/api/suppliers/${aliceSupplier.id}`, { name: 'Hacked' })).statusCode).toBe(404);
    expect((await bob.delete(`/api/suppliers/${aliceSupplier.id}`)).statusCode).toBe(404);
    expect((await move(bob, aliceProduct.id, 100)).statusCode).toBe(404);
    expect((await move(bob, aliceProduct.id, -100, 'sale')).statusCode).toBe(404);
    expect((await bob.post('/api/stock/stocktake', { productId: aliceProduct.id, countedQuantity: 0 })).statusCode).toBe(404);
    expect((await bob.get(`/api/products/${aliceProduct.id}/movements`)).statusCode).toBe(404);

    const after = (await alice.get('/api/stock?search=Alice%20secret')).json();
    expect(after.items[0]).toMatchObject({ name: 'Alice secret', quantity: 10, ean: EAN_A });
    expect((await alice.get('/api/suppliers')).json().items[0].name).toBe('Alice supplier');
    const history = (await alice.get(`/api/products/${aliceProduct.id}/movements`)).json();
    expect(history.total).toBe(1);
  });

  it('ignores a workspace id supplied by the client', async () => {
    const bobWorkspace = (await ctx.pool.query(`SELECT workspace_id FROM users WHERE email = 'bob@example.com'`)).rows[0].workspace_id;
    const aliceWorkspace = (await ctx.pool.query(`SELECT workspace_id FROM users WHERE email = 'alice@example.com'`)).rows[0].workspace_id;
    const sneaky = await bob.post('/api/products', { name: 'Sneaky', workspaceId: aliceWorkspace, workspace_id: aliceWorkspace });
    expect(sneaky.statusCode).toBe(201);
    const { rows } = await ctx.pool.query('SELECT workspace_id FROM products WHERE id = $1', [sneaky.json().id]);
    expect(rows[0].workspace_id).toBe(bobWorkspace);
  });

  it('lets two shops use the same barcode and tax number', async () => {
    expect((await bob.post('/api/products', { name: 'Bob chocolate', ean: EAN_A })).statusCode).toBe(201);
    expect((await bob.post('/api/suppliers', { name: 'Bob supplier', taxId: '500000009' })).statusCode).toBe(201);
  });

  it('keeps audit entries inside each shop', async () => {
    const { rows } = await ctx.pool.query(
      `SELECT u.email, count(*)::int AS n
         FROM audit_log a JOIN users u ON u.workspace_id = a.workspace_id
        WHERE a.entity IN ('product', 'supplier') GROUP BY u.email ORDER BY u.email`,
    );
    const actors = await ctx.pool.query(`SELECT DISTINCT a.actor, u.email FROM audit_log a JOIN users u ON u.workspace_id = a.workspace_id WHERE a.entity IN ('product','supplier')`);
    expect(actors.rows.every((r) => r.actor === r.email)).toBe(true);
    expect(rows.length).toBe(2);
  });
});

describeDb('demo sandbox data', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({ DEMO_MODE: 'true', DEMO_STARTS_PER_HOUR: '1000' });
  });
  afterAll(async () => ctx?.close());

  async function startDemo() {
    const response = await client(ctx.app).post('/api/demo/start');
    expect(response.statusCode).toBe(201);
    return { api: client(ctx.app, sessionCookie(response)), workspaceId: response.json().workspace.id as string };
  }

  it('lets a demo visitor use the shop and keeps visitors apart', async () => {
    const one = await startDemo();
    const two = await startDemo();

    const stock = (await one.api.get('/api/stock?limit=100')).json();
    expect(stock.total).toBe(16);
    expect(stock.lowCount).toBeGreaterThanOrEqual(3);
    expect((await one.api.get('/api/stock?lowOnly=true')).json().items.length).toBe(stock.lowCount);

    const product = await addProduct(one.api, { name: 'Only in sandbox one' });
    expect((await move(one.api, product.id, 3)).statusCode).toBe(201);
    expect((await two.api.get('/api/stock?search=sandbox%20one')).json().items).toEqual([]);
    expect((await move(two.api, product.id, 3)).statusCode).toBe(404);
    const audit = await ctx.pool.query(`SELECT DISTINCT actor FROM audit_log WHERE workspace_id = $1 AND entity = 'product'`, [one.workspaceId]);
    expect(audit.rows).toEqual([{ actor: 'demo' }]);
  });

  it('stops a sandbox from growing without bound', async () => {
    const { api, workspaceId } = await startDemo();

    await ctx.pool.query(
      `INSERT INTO products (workspace_id, name) SELECT $1, 'Filler ' || n FROM generate_series(1, 100) n LIMIT (100 - (SELECT count(*) FROM products WHERE workspace_id = $1))`,
      [workspaceId],
    );
    const product = await api.post('/api/products', { name: 'One too many' });
    expect(product.statusCode).toBe(409);
    expect(product.json().error).toBe('demo_limit');

    await ctx.pool.query(
      `INSERT INTO suppliers (workspace_id, name) SELECT $1, 'Filler ' || n FROM generate_series(1, 30) n LIMIT (30 - (SELECT count(*) FROM suppliers WHERE workspace_id = $1))`,
      [workspaceId],
    );
    expect((await api.post('/api/suppliers', { name: 'One too many' })).statusCode).toBe(409);

    const anyProduct = (await ctx.pool.query('SELECT id FROM products WHERE workspace_id = $1 LIMIT 1', [workspaceId])).rows[0].id as string;
    await ctx.pool.query(
      `INSERT INTO stock_movements (workspace_id, product_id, quantity_delta, reason)
       SELECT $1, $2, 1, 'adjustment' FROM generate_series(1, 1000 - (SELECT count(*) FROM stock_movements WHERE workspace_id = $1)::int)`,
      [workspaceId, anyProduct],
    );
    const blocked = await move(api, anyProduct, 1);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toBe('demo_limit');

    // A count that finds a difference needs a new row, so it is blocked too; a matching count adds nothing and is fine.
    const current = (await ctx.pool.query('SELECT COALESCE(SUM(quantity_delta), 0)::float8 AS q FROM stock_movements WHERE product_id = $1', [anyProduct])).rows[0].q as number;
    expect((await api.post('/api/stock/stocktake', { productId: anyProduct, countedQuantity: current + 5 })).statusCode).toBe(409);
    expect((await api.post('/api/stock/stocktake', { productId: anyProduct, countedQuantity: current })).statusCode).toBe(200);
  });

});

describeDb('a real shop is not limited like a demo sandbox', () => {
  it('can hold more products than a sandbox may', async () => {
    const ctx = await createTestContext();
    try {
      const { api, workspaceId } = await newOwner(ctx, 'real@example.com');
      await ctx.pool.query(`INSERT INTO products (workspace_id, name) SELECT $1, 'Item ' || n FROM generate_series(1, 120) n`, [workspaceId]);
      expect((await api.post('/api/products', { name: 'Item 121' })).statusCode).toBe(201);
    } finally {
      await ctx.close();
    }
  });
});
