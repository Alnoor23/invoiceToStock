import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expiringList, remainingBatches, reorderList, slowMovers, summaryFacts, templateSummary, type LedgerRow, type ProductFacts } from '../src/insights/compute.js';
import { client, createOwner, createTestContext, signIn, TEST_DB_URL, type TestContext } from './helpers.js';

const describeDb = TEST_DB_URL ? describe : describe.skip;
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-19T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

const facts = (over: Partial<ProductFacts> & { name: string }): ProductFacts => ({
  productId: over.name,
  unit: 'unit',
  stock: 10,
  minStock: null,
  soldLast30: 0,
  firstSeenAt: ago(90),
  lastSoldAt: null,
  supplierName: null,
  ...over,
});

describe('reorder list', () => {
  it('lists what is at or below its minimum, out of stock (or oversold) first, then by days left', () => {
    const list = reorderList([
      facts({ name: 'Plenty', stock: 50, minStock: 10, soldLast30: 30 }),
      facts({ name: 'Low slow', stock: 5, minStock: 6, soldLast30: 3 }),
      facts({ name: 'Low fast', stock: 4, minStock: 6, soldLast30: 90 }),
      facts({ name: 'Out', stock: 0, minStock: 12, soldLast30: 24, supplierName: 'Aurora' }),
      facts({ name: 'No minimum', stock: 0, minStock: null }),
      facts({ name: 'Oversold', stock: -2, minStock: null }),
    ]);
    expect(list.map((i) => [i.name, i.level])).toEqual([
      ['Out', 'out'],
      ['Oversold', 'out'],
      ['Low fast', 'low'],
      ['Low slow', 'low'],
    ]);
    expect(list[0]).toMatchObject({ supplierName: 'Aurora', daysLeft: 0 });
  });

  it('suggests enough for twice the minimum, or three weeks of the current pace', () => {
    const [byMinimum] = reorderList([facts({ name: 'A', stock: 4, minStock: 12, soldLast30: 3 })]);
    expect(byMinimum!.suggested).toBe(20); // 2 x 12 - 4
    const [byPace] = reorderList([facts({ name: 'B', stock: 2, minStock: 6, soldLast30: 90 })]);
    expect(byPace!.suggested).toBe(61); // 3 per day x 21 days - 2
  });

  it('rounds kilos up to a tenth and never suggests nothing', () => {
    const [kg] = reorderList([facts({ name: 'Bananas', unit: 'kg', stock: 1.25, minStock: 5, soldLast30: 0 })]);
    expect(kg!.suggested).toBe(8.8); // 10 - 1.25 = 8.75
    const [edge] = reorderList([facts({ name: 'Edge', stock: 6, minStock: 6, soldLast30: 0 })]);
    expect(edge!.suggested).toBeGreaterThanOrEqual(1);
  });

  it('works out days left from the last 30 days, and says nothing when nothing sold', () => {
    const [a, b] = reorderList([facts({ name: 'A', stock: 6, minStock: 6, soldLast30: 30 }), facts({ name: 'B', stock: 6, minStock: 6, soldLast30: 0 })]);
    expect(a).toMatchObject({ name: 'A', daysLeft: 6 });
    expect(b).toMatchObject({ name: 'B', daysLeft: null });
  });
});

describe('slow movers', () => {
  const sold = (n: number) => facts({ name: `Seller ${n}`, soldLast30: 20, stock: 10 });
  const enough = 8;

  it('cannot judge until sales or stocktakes have been recorded', () => {
    expect(slowMovers([facts({ name: 'X', stock: 30 })], NOW, 2)).toEqual({ items: [], available: false });
  });

  it('lists products that sold nothing, and products with more than 90 days of stock', () => {
    const { items, available } = slowMovers(
      [
        facts({ name: 'Nothing sold', stock: 27 }),
        facts({ name: 'Very slow', stock: 18, soldLast30: 2 }), // 270 days
        facts({ name: 'Fine', stock: 18, soldLast30: 30 }), // 18 days
        facts({ name: 'Borderline', stock: 90, soldLast30: 30 }), // exactly 90 days: not slow
        facts({ name: 'Empty shelf', stock: 0 }),
        ...Array.from({ length: 3 }, (_, n) => sold(n)),
      ],
      NOW,
      enough,
    );
    expect(available).toBe(true);
    expect(items.map((i) => i.name)).toEqual(['Nothing sold', 'Very slow']);
    expect(items[1]).toMatchObject({ daysOfStock: 270 });
  });

  it('leaves a product that is too new to judge, and one that has no history', () => {
    const { items } = slowMovers([facts({ name: 'New', stock: 30, firstSeenAt: ago(10) }), facts({ name: 'No history', stock: 30, firstSeenAt: null })], NOW, enough);
    expect(items).toEqual([]);
  });

  it('puts nothing-sold first, then the longest supply', () => {
    const { items } = slowMovers(
      [
        facts({ name: 'B', stock: 18, soldLast30: 2 }),
        facts({ name: 'C', stock: 5, soldLast30: 0 }),
        facts({ name: 'A', stock: 40, soldLast30: 1 }),
        facts({ name: 'D', stock: 50, soldLast30: 0 }),
      ],
      NOW,
      enough,
    );
    expect(items.map((i) => i.name)).toEqual(['D', 'C', 'A', 'B']);
  });
});

describe('expiring batches (first-expired-first-out)', () => {
  const row = (productId: string, delta: number, daysAgo: number, expiryDate: string | null = null, id = 0): LedgerRow => ({ productId, delta, at: ago(daysAgo), id, expiryDate });

  it('takes what leaves off the batch that expires first', () => {
    const batches = remainingBatches([
      row('p', 10, 5, '2026-12-25', 1),
      row('p', 10, 4, '2026-12-22', 2),
      row('p', -12, 1, null, 3),
    ]);
    // 12 went: 10 from the batch expiring on the 22nd, 2 from the one expiring on the 25th.
    expect(batches.get('p')).toEqual([{ expiryDate: '2026-12-25', quantity: 8 }]);
  });

  it('does not let a sale touch a batch that had not arrived yet', () => {
    const batches = remainingBatches([row('p', -4, 6, null, 1), row('p', 10, 3, '2026-12-30', 2)]);
    expect(batches.get('p')).toEqual([{ expiryDate: '2026-12-30', quantity: 10 }]);
  });

  it('lets stock without a date go after the dated batches, and forgets empty batches', () => {
    const batches = remainingBatches([row('p', 20, 9, null, 1), row('p', 5, 4, '2026-12-21', 2), row('p', -5, 2, null, 3), row('p', -3, 1, null, 4)]);
    // 5 left the dated batch first; the next 3 came out of the undated stock.
    expect(batches.has('p')).toBe(false);
    const some = remainingBatches([row('p', 5, 4, '2026-12-21', 1), row('p', -3, 1, null, 2)]);
    expect(some.get('p')).toEqual([{ expiryDate: '2026-12-21', quantity: 2 }]);
  });

  it('keeps products apart', () => {
    const batches = remainingBatches([row('a', 5, 2, '2026-12-21', 1), row('b', 5, 2, '2026-12-22', 2), row('a', -5, 1, null, 3)]);
    expect([...batches.keys()]).toEqual(['b']);
  });

  it('marks batches expired, soon or upcoming, and leaves out those more than 30 days away', () => {
    const names = new Map([['p', { name: 'Eggs', unit: 'unit' }], ['k', { name: 'Bananas', unit: 'kg' }]]);
    const batches = new Map([
      ['p', [{ expiryDate: '2026-12-18', quantity: 3 }, { expiryDate: '2026-12-26', quantity: 6 }, { expiryDate: '2026-12-27', quantity: 4 }, { expiryDate: '2027-01-18', quantity: 2 }, { expiryDate: '2027-01-19', quantity: 9 }]],
      ['k', [{ expiryDate: '2026-12-19', quantity: 1.2500001 }]],
    ]);
    const list = expiringList(batches, names, '2026-12-19');
    expect(list.map((i) => [i.name, i.expiryDate, i.daysLeft, i.status, i.quantity])).toEqual([
      ['Eggs', '2026-12-18', -1, 'expired', 3],
      ['Bananas', '2026-12-19', 0, 'soon', 1.25],
      ['Eggs', '2026-12-26', 7, 'soon', 6],
      ['Eggs', '2026-12-27', 8, 'upcoming', 4],
      ['Eggs', '2027-01-18', 30, 'upcoming', 2],
    ]);
  });
});

describe('written summary without AI', () => {
  it('puts the order, the shelf, and the slow stock into plain sentences', () => {
    const reorder = reorderList([
      facts({ name: 'Cerveja', stock: 0, minStock: 48, soldLast30: 330 }),
      facts({ name: 'Pão', stock: 4, minStock: 6, soldLast30: 90 }),
    ]);
    const slow = slowMovers([facts({ name: 'Bolacha', stock: 27 })], NOW, 10).items;
    const expiring = expiringList(new Map([['x', [{ expiryDate: '2026-12-18', quantity: 3 }, { expiryDate: '2026-12-22', quantity: 6 }]]]), new Map([['x', { name: 'Ovos', unit: 'unit' }]]), '2026-12-19');
    const text = templateSummary({ reorder, slow, expiring });
    expect(text).toContain('Order first: Cerveja (out of stock), Pão (about 1 day left).');
    expect(text).toContain('Take off the shelf: 3 Ovos (yesterday).');
    expect(text).toContain('Sell first: 6 Ovos (best before in 3 days).');
    expect(text).toContain('Not selling: Bolacha (27 on the shelf).');
  });

  it('does not tell anyone to sell first what is weeks away from its date', () => {
    const expiring = expiringList(new Map([['x', [{ expiryDate: '2027-01-10', quantity: 24 }]]]), new Map([['x', { name: 'Leite', unit: 'unit' }]]), '2026-12-19');
    expect(expiring).toHaveLength(1);
    expect(templateSummary({ reorder: [], slow: [], expiring })).toMatch(/Nothing needs attention/);
  });

  it('says so when nothing needs attention', () => {
    expect(templateSummary({ reorder: [], slow: [], expiring: [] })).toMatch(/Nothing needs attention/);
  });

  it('shows the AI names and numbers only', () => {
    const f = summaryFacts({ reorder: reorderList([facts({ name: 'Leite', stock: 1, minStock: 6, supplierName: 'Aurora' })]), slow: [], expiring: [] });
    expect(JSON.stringify(f)).not.toMatch(/productId|id"/);
    expect(f.toReorder[0]).toMatchObject({ product: 'Leite', usualSupplier: 'Aurora' });
  });
});

// ---- With a database ----

describeDb('insights API', () => {
  let ctx: TestContext;
  let ai: { url: string; replies: string[]; prompts: string[]; close(): Promise<void> };

  beforeAll(async () => {
    const replies: string[] = [];
    const prompts: string[] = [];
    const server: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { messages: { content: unknown }[] };
        prompts.push(body.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n'));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: replies.shift() ?? 'Order the milk first.' } }] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    ai = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, replies, prompts, close: () => new Promise<void>((r) => server.close(() => r())) };
    ctx = await createTestContext({ AI_PROVIDER: 'openai-compatible', AI_MODEL: 'fake', AI_BASE_URL: ai.url });
  });
  afterAll(async () => {
    await ctx?.close();
    await ai?.close();
  });

  async function shop() {
    const email = `${randomUUID().slice(0, 8)}@example.com`;
    const { workspaceId } = await createOwner(ctx, { email, password: 'correct horse battery' });
    return { workspaceId, api: client(ctx.app, await signIn(ctx, email, 'correct horse battery')) };
  }
  async function product(s: Awaited<ReturnType<typeof shop>>, name: string, minStock: number | null, unit = 'unit') {
    const r = await s.api.post('/api/products', { name, unit, minStock });
    expect(r.statusCode).toBe(201);
    return r.json().id as string;
  }
  const move = (workspaceId: string, productId: string, delta: number, daysAgo: number, reason = 'adjustment', expiry: string | null = null) =>
    ctx.pool.query(
      `INSERT INTO stock_movements (workspace_id, product_id, quantity_delta, reason, created_at, expiry_date) VALUES ($1, $2, $3, $4, now() - ($5 || ' days')::interval, $6)`,
      [workspaceId, productId, delta, reason, String(daysAgo), expiry],
    );

  it('needs a signed-in user', async () => {
    expect((await client(ctx.app).get('/api/insights')).statusCode).toBe(401);
    expect((await client(ctx.app).post('/api/insights/summary', {})).statusCode).toBe(401);
  });

  it('is empty for a new shop, and says slow movers cannot be judged yet', async () => {
    const s = await shop();
    const body = (await s.api.get('/api/insights')).json();
    expect(body).toMatchObject({ reorder: [], slow: [], slowAvailable: false, expiring: [] });
  });

  it('works out reorder, slow and expiring from the ledger, for this shop only', async () => {
    const s = await shop();
    const other = await shop();
    const milk = await product(s, 'Milk', 10);
    const biscuits = await product(s, 'Biscuits', null);
    const eggs = await product(s, 'Eggs', 4);
    const water = await product(s, 'Water', null);
    const mine = await product(other, 'Other shop milk', 10);

    await move(s.workspaceId, milk, 30, 60);
    for (let d = 1; d <= 22; d += 1) await move(s.workspaceId, milk, -1, d, 'sale'); // 8 left, minimum 10, 22 sold in 30 days
    await move(s.workspaceId, biscuits, 40, 60); // never sells
    await move(s.workspaceId, eggs, 20, 40);
    await move(s.workspaceId, eggs, 12, 2, 'adjustment', new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10));
    await move(s.workspaceId, eggs, -8, 1, 'sale'); // 8 of the dated 12 are gone... no: undated 20 stay, dated batch loses 8
    await move(s.workspaceId, water, 50, 60);
    await move(s.workspaceId, water, -20, 10, 'sale');
    await move(other.workspaceId, mine, 1, 5);

    const body = (await s.api.get('/api/insights')).json();
    expect(body.reorder.map((i: { name: string }) => i.name)).toEqual(['Milk']);
    expect(body.reorder[0]).toMatchObject({ level: 'low', stock: 8, minStock: 10, soldLast30: 22 });
    expect(body.slowAvailable).toBe(true);
    expect(body.slow.map((i: { name: string }) => i.name)).toEqual(['Biscuits']);
    expect(body.expiring).toHaveLength(1);
    expect(body.expiring[0]).toMatchObject({ name: 'Eggs', quantity: 4, daysLeft: 3, status: 'soon' });
    expect(JSON.stringify(body)).not.toContain('Other shop');
  });

  it('names the supplier a product last arrived from', async () => {
    const s = await shop();
    const id = await product(s, 'Rice', 10);
    await move(s.workspaceId, id, 2, 3);
    const supplier = await ctx.pool.query(`INSERT INTO suppliers (workspace_id, name) VALUES ($1, 'Distribuição Aurora') RETURNING id`, [s.workspaceId]);
    const invoice = await ctx.pool.query(
      `INSERT INTO invoices (workspace_id, supplier_id, status, approved_at) VALUES ($1, $2, 'approved', now()) RETURNING id`,
      [s.workspaceId, supplier.rows[0].id],
    );
    await ctx.pool.query(`INSERT INTO invoice_lines (invoice_id, line_no, description, quantity, product_id) VALUES ($1, 1, 'Rice', 1, $2)`, [invoice.rows[0].id, id]);
    const body = (await s.api.get('/api/insights')).json();
    expect(body.reorder[0]).toMatchObject({ name: 'Rice', supplierName: 'Distribuição Aurora' });
  });

  it('writes a summary with the shop\'s AI from names and numbers, and trims what comes back', async () => {
    const s = await shop();
    const id = await product(s, 'Leite meio-gordo', 24);
    await move(s.workspaceId, id, 5, 3);
    ai.replies.push('  Order   the milk\n\nfirst.  ');
    const response = await s.api.post('/api/insights/summary', {});
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ text: 'Order the milk first.', source: 'ai' });
    const prompt = ai.prompts.at(-1)!;
    expect(prompt).toContain('Leite meio-gordo');
    expect(prompt).not.toContain(s.workspaceId);
  });

  it('says plainly when there is no AI', async () => {
    const bare = await createTestContext();
    try {
      const { workspaceId: _ignored } = await createOwner(bare, { email: 'plain@example.com', password: 'correct horse battery' });
      const api = client(bare.app, await signIn(bare, 'plain@example.com', 'correct horse battery'));
      const response = await api.post('/api/insights/summary', {});
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ error: 'ai_not_configured' });
    } finally {
      await bare.close();
    }
  });

  it('shows the demo shop its own story, and writes the summary without any AI', async () => {
    const demoCtx = await createTestContext({ DEMO_MODE: 'true', DEMO_STARTS_PER_HOUR: '1000' });
    try {
      const start = await client(demoCtx.app).post('/api/demo/start');
      const api = client(demoCtx.app, `its_session=${start.cookies.find((c) => c.name === 'its_session')!.value}`);
      const body = (await api.get('/api/insights')).json();
      const names = (list: { name: string }[]) => list.map((i) => i.name);
      expect(names(body.reorder)).toEqual(expect.arrayContaining(['Cerveja lager 33 cl', 'Pão de forma', 'Azeite virgem extra 750 ml']));
      expect(body.reorder[0]).toMatchObject({ name: 'Cerveja lager 33 cl', level: 'out' });
      expect(body.slowAvailable).toBe(true);
      expect(names(body.slow)).toEqual(expect.arrayContaining(['Bolacha Maria 200 g', 'Açúcar 1 kg']));
      expect(body.expiring.map((i: { name: string; status: string }) => `${i.name}:${i.status}`)).toEqual(
        expect.arrayContaining(['Pão de forma:expired', 'Ovos classe M, dúzia:soon', 'Bananas:soon', 'Leite meio-gordo 1 L:upcoming']),
      );

      const summary = (await api.post('/api/insights/summary', {})).json();
      expect(summary.source).toBe('template');
      expect(summary.text).toContain('Order first: Cerveja lager 33 cl (out of stock)');
    } finally {
      await demoCtx.close();
    }
  }, 60_000);
});
