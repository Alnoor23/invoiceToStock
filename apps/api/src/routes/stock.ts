import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import {
  listQuerySchema,
  movementCreateSchema,
  stockQuerySchema,
  stocktakeCreateSchema,
  type Movement,
  type MovementResult,
  type StockItem,
} from '@invoice-to-stock/shared';
import { audit } from '../audit.js';
import { requireAuth } from '../auth/plugin.js';
import { actorOf, assertDemoRoom, escapeLike, idParam, searchClause } from '../data-helpers.js';
import type { Queryable } from '../db.js';
import { withTransaction } from '../db.js';
import { ApiError, notFound, parse } from '../errors.js';

/**
 * Products with their current stock, worked out from the ledger. Written out (rather than using the
 * product_stock view) so the workspace filter is applied before any movements are added up.
 */
const STOCK_ROWS = `
  SELECT p.id AS product_id, p.name, p.ean, p.unit, p.min_stock, p.archived_at, s.quantity,
         (s.quantity < 0 OR (p.min_stock IS NOT NULL AND s.quantity <= p.min_stock)) AS low
    FROM products p
   CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(m.quantity_delta), 0)::numeric(14, 3) AS quantity
           FROM stock_movements m
          WHERE m.product_id = p.id
         ) s`;

interface StockRow {
  product_id: string;
  name: string;
  ean: string | null;
  unit: string;
  min_stock: string | null;
  archived_at: Date | null;
  quantity: string;
  low: boolean;
}

const toStockItem = (row: StockRow): StockItem => ({
  productId: row.product_id,
  name: row.name,
  ean: row.ean,
  unit: row.unit,
  quantity: Number(row.quantity),
  minStock: row.min_stock === null ? null : Number(row.min_stock),
  low: row.low,
  archived: row.archived_at !== null,
});

/**
 * Lock the product row for the rest of the transaction and check it is usable. Everything that
 * changes a product's stock goes through here, so two requests for the same product take turns
 * and a stocktake can never be computed from a number that is already out of date.
 */
async function lockProduct(tx: Queryable, workspaceId: string, productId: string): Promise<void> {
  const { rows } = await tx.query<{ archived_at: Date | null }>(
    'SELECT archived_at FROM products WHERE id = $1 AND workspace_id = $2 FOR UPDATE',
    [productId, workspaceId],
  );
  const product = rows[0];
  if (!product) throw notFound('Product');
  if (product.archived_at !== null) {
    throw new ApiError(409, 'product_archived', 'This product is archived. Restore it before changing its stock.');
  }
}

async function currentQuantity(tx: Queryable, productId: string): Promise<number> {
  const { rows } = await tx.query<{ quantity: string }>(
    'SELECT COALESCE(SUM(quantity_delta), 0)::numeric(14, 3) AS quantity FROM stock_movements WHERE product_id = $1',
    [productId],
  );
  return Number(rows[0]?.quantity ?? 0);
}

export async function stockRoutes(app: FastifyInstance, { db }: { db: pg.Pool }) {
  app.get('/api/stock', async (request) => {
    const auth = requireAuth(request);
    const query = parse(stockQuerySchema, request.query);

    const params: unknown[] = [auth.workspace.id];
    let where = 'p.workspace_id = $1';
    if (!query.includeArchived) where += ' AND p.archived_at IS NULL';
    if (query.search) {
      params.push(escapeLike(query.search));
      where += ` AND ${searchClause(['p.name', 'p.ean'], params.length)}`;
    }
    const filtered = `SELECT * FROM (${STOCK_ROWS} WHERE ${where}) t ${query.lowOnly ? 'WHERE low' : ''}`;

    const [items, total, lowCount] = await Promise.all([
      db.query<StockRow>(
        `${filtered} ORDER BY lower(name), product_id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, query.limit, query.offset],
      ),
      db.query<{ n: number }>(`SELECT count(*)::int AS n FROM (${filtered}) c`, params),
      db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM (${STOCK_ROWS} WHERE p.workspace_id = $1 AND p.archived_at IS NULL) t WHERE low`,
        [auth.workspace.id],
      ),
    ]);
    return {
      items: items.rows.map(toStockItem),
      total: total.rows[0]?.n ?? 0,
      lowCount: lowCount.rows[0]?.n ?? 0,
    };
  });

  /** Record a sale, an expiry, an adjustment or a correction. */
  app.post('/api/stock/movements', async (request, reply) => {
    const auth = requireAuth(request);
    const body = parse(movementCreateSchema, request.body);

    const result = await withTransaction(db, async (tx): Promise<MovementResult> => {
      await lockProduct(tx, auth.workspace.id, body.productId);
      await assertDemoRoom(tx, auth, 'movements');
      await tx.query(
        `INSERT INTO stock_movements (workspace_id, product_id, quantity_delta, reason, note)
         VALUES ($1, $2, $3, $4, $5)`,
        [auth.workspace.id, body.productId, body.quantityDelta, body.reason, body.note ?? null],
      );
      await audit(tx, { workspaceId: auth.workspace.id, actor: actorOf(auth) }, 'stock.moved', 'product', body.productId, {
        delta: body.quantityDelta,
        reason: body.reason,
      });
      return { quantity: await currentQuantity(tx, body.productId), delta: body.quantityDelta };
    });
    return reply.code(201).send(result);
  });

  /**
   * Record what was counted on the shelf. The movement added is the difference between the count and
   * what the books say. The product is locked, so that difference cannot go stale before it is saved.
   */
  app.post('/api/stock/stocktake', async (request) => {
    const auth = requireAuth(request);
    const body = parse(stocktakeCreateSchema, request.body);

    return withTransaction(db, async (tx): Promise<MovementResult> => {
      await lockProduct(tx, auth.workspace.id, body.productId);

      // The subtraction happens in the database (exact decimals), not in JavaScript floating point.
      const { rows } = await tx.query<{ delta: string }>(
        `SELECT ($2::numeric - COALESCE(SUM(quantity_delta), 0)) AS delta
           FROM stock_movements WHERE product_id = $1`,
        [body.productId, body.countedQuantity],
      );
      const delta = rows[0]!.delta;
      if (Number(delta) === 0) return { quantity: body.countedQuantity, delta: 0 }; // the count matches the books

      await assertDemoRoom(tx, auth, 'movements');
      await tx.query(
        `INSERT INTO stock_movements (workspace_id, product_id, quantity_delta, reason, note)
         VALUES ($1, $2, $3, 'stocktake', $4)`,
        [auth.workspace.id, body.productId, delta, body.note ?? null],
      );
      await audit(tx, { workspaceId: auth.workspace.id, actor: actorOf(auth) }, 'stock.counted', 'product', body.productId, {
        counted: body.countedQuantity,
        delta: Number(delta),
      });
      return { quantity: body.countedQuantity, delta: Number(delta) };
    });
  });

  /** Newest first. */
  app.get('/api/products/:id/movements', async (request) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    const query = parse(listQuerySchema, request.query);

    const product = await db.query('SELECT 1 FROM products WHERE id = $1 AND workspace_id = $2', [id, auth.workspace.id]);
    if (product.rowCount === 0) throw notFound('Product');

    const [items, total] = await Promise.all([
      db.query<{ id: string; quantity_delta: string; reason: Movement['reason']; note: string | null; created_at: Date }>(
        `SELECT id, quantity_delta, reason, note, created_at FROM stock_movements
          WHERE product_id = $1 AND workspace_id = $2
          ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4`,
        [id, auth.workspace.id, query.limit, query.offset],
      ),
      db.query<{ n: number }>('SELECT count(*)::int AS n FROM stock_movements WHERE product_id = $1 AND workspace_id = $2', [
        id,
        auth.workspace.id,
      ]),
    ]);
    return {
      items: items.rows.map(
        (row): Movement => ({
          id: Number(row.id),
          quantityDelta: Number(row.quantity_delta),
          reason: row.reason,
          note: row.note,
          createdAt: row.created_at.toISOString(),
        }),
      ),
      total: total.rows[0]?.n ?? 0,
    };
  });
}
