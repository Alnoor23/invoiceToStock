import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import {
  listQuerySchema,
  supplierCreateSchema,
  supplierUpdateSchema,
  type Supplier,
} from '@invoice-to-stock/shared';
import { audit } from '../audit.js';
import { requireAuth } from '../auth/plugin.js';
import { actorOf, assertDemoRoom, escapeLike, idParam, searchClause, UpdateBuilder } from '../data-helpers.js';
import { withTransaction } from '../db.js';
import { ApiError, isPgError, notFound, parse, PG_UNIQUE_VIOLATION } from '../errors.js';

interface SupplierRow {
  id: string;
  name: string;
  tax_id: string | null;
  created_at: Date;
}

const COLUMNS = 'id, name, tax_id, created_at';

const toSupplier = (row: SupplierRow): Supplier => ({
  id: row.id,
  name: row.name,
  taxId: row.tax_id,
  createdAt: row.created_at.toISOString(),
});

const duplicateTaxId = () =>
  new ApiError(409, 'duplicate', 'A supplier with this tax number already exists', {
    taxId: 'A supplier with this tax number already exists',
  });

export async function supplierRoutes(app: FastifyInstance, { db }: { db: pg.Pool }) {
  app.get('/api/suppliers', async (request) => {
    const auth = requireAuth(request);
    const query = parse(listQuerySchema, request.query);

    const params: unknown[] = [auth.workspace.id];
    let where = 'workspace_id = $1';
    if (query.search) {
      params.push(escapeLike(query.search));
      where += ` AND ${searchClause(['name', 'tax_id'], params.length)}`;
    }
    const [items, total] = await Promise.all([
      db.query<SupplierRow>(
        `SELECT ${COLUMNS} FROM suppliers WHERE ${where}
          ORDER BY lower(name), id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, query.limit, query.offset],
      ),
      db.query<{ n: number }>(`SELECT count(*)::int AS n FROM suppliers WHERE ${where}`, params),
    ]);
    return { items: items.rows.map(toSupplier), total: total.rows[0]?.n ?? 0 };
  });

  app.post('/api/suppliers', async (request, reply) => {
    const auth = requireAuth(request);
    const body = parse(supplierCreateSchema, request.body);
    try {
      const supplier = await withTransaction(db, async (tx) => {
        await assertDemoRoom(tx, auth, 'suppliers');
        const { rows } = await tx.query<SupplierRow>(
          `INSERT INTO suppliers (workspace_id, name, tax_id) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`,
          [auth.workspace.id, body.name, body.taxId ?? null],
        );
        const created = rows[0]!;
        await audit(tx, { workspaceId: auth.workspace.id, actor: actorOf(auth) }, 'supplier.created', 'supplier', created.id, {
          name: created.name,
        });
        return toSupplier(created);
      });
      return reply.code(201).send(supplier);
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) throw duplicateTaxId();
      throw error;
    }
  });

  app.patch('/api/suppliers/:id', async (request) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    const body = parse(supplierUpdateSchema, request.body);

    const update = new UpdateBuilder([id, auth.workspace.id]);
    if (body.name !== undefined) update.set('name', body.name);
    if (body.taxId !== undefined) update.set('tax_id', body.taxId);

    try {
      return await withTransaction(db, async (tx) => {
        const { rows } = await tx.query<SupplierRow>(
          `UPDATE suppliers SET ${update.sql} WHERE id = $1 AND workspace_id = $2 RETURNING ${COLUMNS}`,
          update.params,
        );
        const updated = rows[0];
        if (!updated) throw notFound('Supplier');
        await audit(tx, { workspaceId: auth.workspace.id, actor: actorOf(auth) }, 'supplier.updated', 'supplier', id, {
          fields: Object.keys(body),
        });
        return toSupplier(updated);
      });
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) throw duplicateTaxId();
      throw error;
    }
  });

  app.delete('/api/suppliers/:id', async (request, reply) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ name: string }>(
        'DELETE FROM suppliers WHERE id = $1 AND workspace_id = $2 RETURNING name',
        [id, auth.workspace.id],
      );
      if (!rows[0]) throw notFound('Supplier');
      await audit(tx, { workspaceId: auth.workspace.id, actor: actorOf(auth) }, 'supplier.deleted', 'supplier', id, {
        name: rows[0].name,
      });
    });
    return reply.code(204).send();
  });
}
