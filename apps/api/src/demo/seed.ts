import { makeEan13 } from '@invoice-to-stock/shared';
import type { Queryable } from '../db.js';

/**
 * A made-up Portuguese corner shop for the public demo.
 *
 * Everything here is invented: no real supplier names, tax numbers or brands. Barcodes start with 20,
 * the range GS1 reserves for in-store use, so none can belong to a real product. The data is
 * deterministic, so every visitor sees the same shop and the tests can rely on it.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** The last two weeks are one sales movement per day; before that they are summed per week, to keep the ledger small. */
const HISTORY_DAYS = 14;
const EARLIER_DAYS = 31;

interface SeedBatch {
  arrivedDaysAgo: number;
  quantity: number;
  /** Negative when the best-before date has already passed. */
  expiresInDays: number;
}

interface SeedProduct {
  name: string;
  unit: 'unit' | 'kg';
  minStock: number;
  /** Stock on the shelf today. Opening stock is computed so that history ends exactly here. */
  stock: number;
  /** Rough units sold on a normal day. */
  dailySales: number;
  /** Nothing has sold for this many days: a slow mover. */
  stoppedSellingDaysAgo?: number;
  /** Deliveries that came with a best-before date. */
  batches?: SeedBatch[];
}

// A few products are deliberately at or below their minimum so the low-stock view has something to show.
export const DEMO_PRODUCTS: readonly SeedProduct[] = [
  { name: 'Leite meio-gordo 1 L', unit: 'unit', minStock: 24, stock: 58, dailySales: 9, batches: [{ arrivedDaysAgo: 1, quantity: 36, expiresInDays: 21 }] },
  { name: 'Pão de forma', unit: 'unit', minStock: 6, stock: 4, dailySales: 3, batches: [{ arrivedDaysAgo: 3, quantity: 12, expiresInDays: -1 }] },
  { name: 'Arroz carolino 1 kg', unit: 'unit', minStock: 10, stock: 31, dailySales: 2 },
  { name: 'Esparguete 500 g', unit: 'unit', minStock: 12, stock: 44, dailySales: 3 },
  { name: 'Azeite virgem extra 750 ml', unit: 'unit', minStock: 6, stock: 5, dailySales: 1 },
  { name: 'Atum em óleo, lata', unit: 'unit', minStock: 20, stock: 63, dailySales: 5 },
  { name: 'Ovos classe M, dúzia', unit: 'unit', minStock: 8, stock: 15, dailySales: 3, batches: [{ arrivedDaysAgo: 2, quantity: 12, expiresInDays: 4 }] },
  { name: 'Água mineral 1,5 L', unit: 'unit', minStock: 36, stock: 120, dailySales: 14 },
  { name: 'Cerveja lager 33 cl', unit: 'unit', minStock: 48, stock: 0, dailySales: 11 },
  { name: 'Sumo de laranja 1 L', unit: 'unit', minStock: 10, stock: 22, dailySales: 2 },
  { name: 'Bolacha Maria 200 g', unit: 'unit', minStock: 10, stock: 27, dailySales: 2, stoppedSellingDaysAgo: 36 },
  { name: 'Café moído 250 g', unit: 'unit', minStock: 8, stock: 9, dailySales: 2 },
  { name: 'Açúcar 1 kg', unit: 'unit', minStock: 10, stock: 18, dailySales: 0.13 },
  { name: 'Papel higiénico, 4 rolos', unit: 'unit', minStock: 10, stock: 36, dailySales: 2 },
  { name: 'Detergente da loiça 750 ml', unit: 'unit', minStock: 6, stock: 11, dailySales: 1 },
  { name: 'Bananas', unit: 'kg', minStock: 5, stock: 7.5, dailySales: 2.4, batches: [{ arrivedDaysAgo: 2, quantity: 6, expiresInDays: 2 }] },
];

export const DEMO_SUPPLIERS: readonly string[] = [
  'Distribuição Aurora, Lda',
  'Frutas do Vale, Lda',
  'Bebidas Atlântico, Lda',
];

/** Small deterministic random generator (mulberry32), so the demo history is the same every time. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Barcode of the n-th demo product (1-based). */
export function demoEan(n: number): string {
  return makeEan13(`200${String(n).padStart(9, '0')}`);
}

export interface DemoSeedResult {
  products: number;
  suppliers: number;
  movements: number;
}

/** Fill an empty demo workspace. Call inside the transaction that creates the workspace. */
export async function seedDemoShop(db: Queryable, workspaceId: string): Promise<DemoSeedResult> {
  await db.query(
    `INSERT INTO suppliers (workspace_id, name) SELECT $1, name FROM unnest($2::text[]) AS name`,
    [workspaceId, DEMO_SUPPLIERS],
  );

  const inserted = await db.query<{ id: string; ean: string }>(
    `INSERT INTO products (workspace_id, name, ean, unit, min_stock)
     SELECT $1, name, ean, unit, min_stock
       FROM unnest($2::text[], $3::text[], $4::text[], $5::numeric[]) AS t(name, ean, unit, min_stock)
     RETURNING id, ean`,
    [
      workspaceId,
      DEMO_PRODUCTS.map((p) => p.name),
      DEMO_PRODUCTS.map((_, i) => demoEan(i + 1)),
      DEMO_PRODUCTS.map((p) => p.unit),
      DEMO_PRODUCTS.map((p) => p.minStock),
    ],
  );
  const idByEan = new Map(inserted.rows.map((row) => [row.ean, row.id]));

  const random = seededRandom(20_260_101);
  const now = Date.now();
  const movements: { productId: string; delta: number; reason: string; note: string; at: Date; expiryDate: string | null }[] = [];

  DEMO_PRODUCTS.forEach((product, index) => {
    const productId = idByEan.get(demoEan(index + 1));
    if (!productId) throw new Error('Demo seed lost a product');
    const step = product.unit === 'kg' ? 10 : 1; // kilos are sold in tenths, units one by one
    const round = (value: number) => Math.round(value * step) / step;

    const stopped = product.stoppedSellingDaysAgo ?? 0;

    // Earlier weeks, summed per week (oldest first), then the last two weeks day by day.
    const sales: { daysAgo: number; quantity: number; note: string }[] = [];
    for (let weekEnd = HISTORY_DAYS + EARLIER_DAYS - 3; weekEnd > HISTORY_DAYS; weekEnd -= 7) {
      const quantity = round(product.dailySales * 7 * (0.6 + random() * 0.8));
      if (quantity > 0 && weekEnd >= stopped) sales.push({ daysAgo: weekEnd, quantity, note: 'Weekly sales' });
    }
    for (let daysAgo = HISTORY_DAYS - 1; daysAgo >= 1; daysAgo--) {
      if (random() < 0.15) continue; // a quiet day
      const quantity = round(product.dailySales * (0.4 + random() * 1.2));
      if (quantity > 0 && daysAgo >= stopped) sales.push({ daysAgo, quantity, note: 'Daily sales' });
    }
    const sold = sales.reduce((sum, sale) => sum + sale.quantity, 0);
    const delivered = (product.batches ?? []).reduce((sum, batch) => sum + batch.quantity, 0);

    // Opening stock is whatever makes the history end at today's stock.
    movements.push({
      productId,
      delta: round(product.stock + sold - delivered),
      reason: 'adjustment',
      note: 'Opening stock',
      at: new Date(now - (HISTORY_DAYS + EARLIER_DAYS) * DAY_MS),
      expiryDate: null,
    });
    for (const batch of product.batches ?? []) {
      movements.push({
        productId,
        delta: batch.quantity,
        reason: 'adjustment',
        note: 'Delivery with a best-before date',
        at: new Date(now - batch.arrivedDaysAgo * DAY_MS),
        expiryDate: new Date(now + batch.expiresInDays * DAY_MS).toISOString().slice(0, 10),
      });
    }
    for (const sale of sales) {
      movements.push({
        productId,
        delta: -sale.quantity,
        reason: 'sale',
        note: sale.note,
        at: new Date(now - sale.daysAgo * DAY_MS + 12 * 60 * 60 * 1000 * random()),
        expiryDate: null,
      });
    }
  });

  // Skip a zero opening movement (the ledger forbids zero), which cannot happen with the data above
  // but would be a confusing failure if someone edits it.
  const rows = movements.filter((m) => m.delta !== 0);
  await db.query(
    `INSERT INTO stock_movements (workspace_id, product_id, quantity_delta, reason, note, created_at, expiry_date)
     SELECT $1, product_id, delta, reason, note, at, expiry_date
       FROM unnest($2::uuid[], $3::numeric[], $4::text[], $5::text[], $6::timestamptz[], $7::date[])
         AS t(product_id, delta, reason, note, at, expiry_date)`,
    [
      workspaceId,
      rows.map((m) => m.productId),
      rows.map((m) => m.delta),
      rows.map((m) => m.reason),
      rows.map((m) => m.note),
      rows.map((m) => m.at),
      rows.map((m) => m.expiryDate),
    ],
  );

  return { products: DEMO_PRODUCTS.length, suppliers: DEMO_SUPPLIERS.length, movements: rows.length };
}
