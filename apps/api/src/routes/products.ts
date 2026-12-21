import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import {
  productCreateSchema,
  productListQuerySchema,
  productUpdateSchema,
  type Product,
} from '@invoice-to-stock/shared';
import { audit } from '../audit.js';
import { requireAuth } from '../auth/plugin.js';
import { actorOf, assertDemoRoom, escapeLike, idParam, searchClause, UpdateBuilder } from '../data-helpers.js';
import { withTransaction } from '../db.js';
import { ApiError, isPgError, notFound, parse, PG_FOREIGN_KEY_VIOLATION, PG_UNIQUE_VIOLATION } from '../errors.js';

interface ProductRow {
  id: string;
  name: string;
  ean: string | null;
  unit: string;
  min_stock: string | null;
  archived_at: Date | null;
  created_at: Date;
}

const COLUMNS = 'id, name, ean, unit, min_stock, archived_at, created_at';

const toProduct = (row: ProductRow): Product => ({
  id: row.id,
  name: row.name,
  ean: row.ean,
  unit: row.unit,
  minStock: row.min_stock === null ? null : Number(row.min_stock),
  archived: row.archived_at !== null,
  createdAt: row.created_at.toISOString(),
});

const duplicateEan = () =>
  new ApiError(409, 'duplicate', 'Another product already uses this barcode', {
    ean: 'Another product already uses this barcode',
  });

export async function productRoutes(app: FastifyInstance, { db }: { db: pg.Pool }) {
  app.get('/api/products', async (request) => {
    const auth = requireAuth(request);
    const query = parse(productListQuerySchema, request.query);

    const params: unknown[] = [auth.workspace.id];
    let where = 'workspace_id = $1';
    if (!query.includeArchived) where += ' AND archived_at IS NULL';
    if (query.search) {
      params.push(escapeLike(query.search));
      where += ` AND ${searchClause(['name', 'ean'], params.length)}`;
    }
    const [items, total] = await Promise.all([
      db.query<ProductRow>(
        `SELECT ${COLUMNS} FROM products WHERE ${where}
          ORDER BY lower(name), id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, query.limit, query.offset],
      ),
      db.query<{ n: number }>(`SELECT count(*)::int AS n FROM products WHERE ${where}`, params),
    ]);
    return { items: items.rows.map(toProduct), total: total.rows[0]?.n ?? 0 };
  });

  app.post('/api/products', async (request, reply) => {
    const auth = requireAuth(request);
    const body = parse(productCreateSchema, request.body);
    try {
      const product = await withTransaction(db, async (tx) => {
        await assertDemoRoom(tx, auth, 'products');
        const { rows } = await tx.query<ProductRow>(
          `INSERT INTO products (workspace_id, name, ean, unit, min_stock)
           VALUES ($1, $2, $3, COALESCE($4, 'unit'), $5) RETURNING ${COLUMNS}`,
          [auth.workspace.id, body.name, body.ean ?? null, body.unit ?? null, body.minStock ?? null],
        );
        const created = rows[0]!;
        await audit(tx, { workspaceId: auth.workspace.id, actor: actorOf(auth) }, 'product.created', 'product', created.id, {
          name: created.name,
        });
        return toProduct(created);
      });
      return reply.code(201).send(product);
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) throw duplicateEan();
      throw error;
    }
  });

  app.patch('/api/products/:id', async (request) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    const body = parse(productUpdateSchema, request.body);

    const update = new UpdateBuilder([id, auth.workspace.id]);
    if (body.name !== undefined) update.set('name', body.name);
    if (body.ean !== undefined) update.set('ean', body.ean);
    if (body.unit !== undefined) update.set('unit', body.unit);
    if (body.minStock !== undefined) update.set('min_stock', body.minStock);
    // Archiving keeps the original date if the product is archived twice.
    if (body.archived !== undefined) {
      update.setExpression('archived_at', 'CASE WHEN $?::boolean THEN COALESCE(archived_at, now()) END', body.archived);
    }

    try {
      return await withTransaction(db, async (tx) => {
        const { rows } = await tx.query<ProductRow>(
          `UPDATE products SET ${update.sql} WHERE id = $1 AND workspace_id = $2 RETURNING ${COLUMNS}`,
          update.params,
        );
        const updated = rows[0];
        if (!updated) throw notFound('Product');
        await audit(tx, { workspaceId: auth.workspace.id, actor: actorOf(auth) }, 'product.updated', 'product', id, {
          fields: Object.keys(body),
        });
        return toProduct(updated);
      });
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) throw duplicateEan();
      throw error;
    }
  });

  app.delete('/api/products/:id', async (request, reply) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    try {
      await withTransaction(db, async (tx) => {
        const { rows } = await tx.query<{ name: string }>(
          'DELETE FROM products WHERE id = $1 AND workspace_id = $2 RETURNING name',
          [id, auth.workspace.id],
        );
        if (!rows[0]) throw notFound('Product');
        await audit(tx, { workspaceId: auth.workspace.id, actor: actorOf(auth) }, 'product.deleted', 'product', id, {
          name: rows[0].name,
        });
      });
    } catch (error) {
      // The ledger is append-only and points at the product, so a product with history cannot go.
      if (isPgError(error, PG_FOREIGN_KEY_VIOLATION)) {
        throw new ApiError(
          409,
          'has_history',
          'This product has stock history, so it cannot be deleted. Archive it instead.',
        );
      }
      throw error;
    }
    return reply.code(204).send();
  });
}
