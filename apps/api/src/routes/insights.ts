import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { SELLING_WINDOW_DAYS, type InsightSummary, type Insights } from '@invoice-to-stock/shared';
import { aiFor } from '../ai/for-workspace.js';
import { AiError } from '../ai/index.js';
import { requireAuth } from '../auth/plugin.js';
import type { Config } from '../config.js';
import { ApiError } from '../errors.js';
import { expiringList, remainingBatches, reorderList, slowMovers, summaryFacts, templateSummary, type LedgerRow, type ProductFacts } from '../insights/compute.js';
import type { Vault } from '../security/vault.js';

interface ProductRow {
  product_id: string;
  name: string;
  unit: string;
  min_stock: number | null;
  stock: number;
  sold30: number;
  first_at: Date | null;
  last_sold_at: Date | null;
  supplier: string | null;
}

/** Taken off the shelf by a sale or a stocktake that found less than expected. */
const SOLD = `m.quantity_delta < 0 AND m.reason IN ('sale', 'stocktake')`;

export async function loadInsights(db: pg.Pool, workspaceId: string, now = new Date()): Promise<Insights> {
  const since = new Date(now.getTime() - SELLING_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const [products, outflows, ledger] = await Promise.all([
    db.query<ProductRow>(
      `SELECT p.id AS product_id, p.name, p.unit, p.min_stock::float8 AS min_stock,
              COALESCE(SUM(m.quantity_delta), 0)::float8 AS stock,
              COALESCE(SUM(-m.quantity_delta) FILTER (WHERE ${SOLD} AND m.created_at >= $2), 0)::float8 AS sold30,
              MIN(m.created_at) AS first_at,
              MAX(m.created_at) FILTER (WHERE ${SOLD}) AS last_sold_at,
              (SELECT COALESCE(s.name, i.supplier_name)
                 FROM invoice_lines l
                 JOIN invoices i ON i.id = l.invoice_id
                 LEFT JOIN suppliers s ON s.id = i.supplier_id
                WHERE l.product_id = p.id AND i.status = 'approved'
                ORDER BY i.approved_at DESC NULLS LAST
                LIMIT 1) AS supplier
         FROM products p
         LEFT JOIN stock_movements m ON m.product_id = p.id AND m.workspace_id = p.workspace_id
        WHERE p.workspace_id = $1 AND p.archived_at IS NULL
        GROUP BY p.id`,
      [workspaceId, since],
    ),
    db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM stock_movements m WHERE m.workspace_id = $1 AND ${SOLD} AND m.created_at >= $2`,
      [workspaceId, since],
    ),
    // Only products that ever had a dated arrival need their history walked.
    db.query<{ product_id: string; delta: number; at: Date; id: string; expiry_date: string | null }>(
      `SELECT m.product_id, m.quantity_delta::float8 AS delta, m.created_at AS at, m.id::text AS id, to_char(m.expiry_date, 'YYYY-MM-DD') AS expiry_date
         FROM stock_movements m
        WHERE m.workspace_id = $1
          AND m.product_id IN (SELECT product_id FROM stock_movements WHERE workspace_id = $1 AND expiry_date IS NOT NULL)
        ORDER BY m.created_at, m.id`,
      [workspaceId],
    ),
  ]);

  const facts: ProductFacts[] = products.rows.map((r) => ({
    productId: r.product_id,
    name: r.name,
    unit: r.unit,
    stock: r.stock,
    minStock: r.min_stock,
    soldLast30: r.sold30,
    firstSeenAt: r.first_at,
    lastSoldAt: r.last_sold_at,
    supplierName: r.supplier,
  }));
  const ledgerRows: LedgerRow[] = ledger.rows.map((r) => ({ productId: r.product_id, delta: r.delta, at: r.at, id: Number(r.id), expiryDate: r.expiry_date }));
  const names = new Map(facts.map((f) => [f.productId, { name: f.name, unit: f.unit }]));
  const slow = slowMovers(facts, now, outflows.rows[0]?.n ?? 0);

  return {
    generatedAt: now.toISOString(),
    reorder: reorderList(facts).slice(0, 100),
    slow: slow.items.slice(0, 100),
    slowAvailable: slow.available,
    expiring: expiringList(remainingBatches(ledgerRows), names, now.toISOString().slice(0, 10)).slice(0, 100),
  };
}

const SYSTEM = [
  'You help the owner of a small shop decide what to do today. You are given three lists as JSON: products to reorder, products that are not selling, and stock that is about to expire.',
  'Write at most six short sentences in plain, friendly English. Say what to order first, what to sell before it expires, and give one gentle idea for slow products, such as a small discount, a bundle, or a spot near the till.',
  'Use only the products and numbers given. Do not invent prices, discounts in percent, or products. No greeting, no headings, no bullet points.',
].join(' ');

export async function insightRoutes(app: FastifyInstance, { db, config, vault }: { db: pg.Pool; config: Config; vault: Vault | null }) {
  app.get('/api/insights', async (request): Promise<Insights> => {
    const auth = requireAuth(request);
    return loadInsights(db, auth.workspace.id);
  });

  app.post(
    '/api/insights/summary',
    { config: { rateLimit: { max: config.AI_RATE_LIMIT_PER_MINUTE, timeWindow: '1 minute' } } },
    async (request): Promise<InsightSummary> => {
      const auth = requireAuth(request);
      const insights = await loadInsights(db, auth.workspace.id);
      const lists = { reorder: insights.reorder, slow: insights.slow, expiring: insights.expiring };

      // The demo has no AI key to spend, so it writes the summary from the lists.
      if (auth.workspace.kind === 'demo') return { text: templateSummary(lists), source: 'template' };

      const { client, problem } = await aiFor(db, config, vault, auth.workspace);
      if (!client) throw new ApiError(409, 'ai_not_configured', problem ?? 'No AI is set up. Add a free key in Settings to get a written summary.');
      try {
        const text = await client.generate({ system: SYSTEM, prompt: JSON.stringify(summaryFacts(lists)), maxOutputTokens: 400 });
        const clean = text.replace(/\s+/g, ' ').trim().slice(0, 1200);
        if (!clean) throw new ApiError(502, 'ai_failed', 'The AI sent back an empty answer. Try again.');
        return { text: clean, source: 'ai' };
      } catch (error) {
        if (error instanceof AiError) throw new ApiError(error.kind === 'rate_limit' ? 429 : 502, 'ai_failed', error.message);
        throw error;
      }
    },
  );
}
