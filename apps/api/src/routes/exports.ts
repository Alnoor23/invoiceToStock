import type { FastifyInstance, FastifyReply } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { requireAuth } from '../auth/plugin.js';
import { parse } from '../errors.js';

const MAX_ROWS = 100_000;

const exportQuerySchema = z.object({
  /** Excel in Portugal expects semicolons. */
  separator: z.enum(['comma', 'semicolon']).default('comma'),
});

type Cell = string | number | boolean | Date | null;

/**
 * One CSV cell. Text that starts with = + - @ (or a tab/CR) would be run as a formula by Excel,
 * so it gets a leading apostrophe; numbers are written as they are.
 */
function cell(value: Cell, separator: string): string {
  if (value === null) return '';
  let text: string;
  if (value instanceof Date) text = value.toISOString();
  else if (typeof value === 'string') text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  else text = String(value);
  return text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function sendCsv(reply: FastifyReply, filename: string, header: string[], rows: Cell[][], separatorName: 'comma' | 'semicolon') {
  const separator = separatorName === 'semicolon' ? ';' : ',';
  const lines = [header, ...rows].map((row) => row.map((value) => cell(value, separator)).join(separator));
  // The byte-order mark makes Excel read accents correctly.
  return reply
    .header('content-type', 'text/csv; charset=utf-8')
    .header('content-disposition', `attachment; filename="${filename}"`)
    .header('x-content-type-options', 'nosniff')
    .send('\ufeff' + lines.join('\r\n') + '\r\n');
}

/** Downloads of a shop's own data, so nobody is locked in. */
export async function exportRoutes(app: FastifyInstance, { db }: { db: pg.Pool }) {
  app.get('/api/export/stock.csv', async (request, reply) => {
    const auth = requireAuth(request);
    const { separator } = parse(exportQuerySchema, request.query);
    const { rows } = await db.query<{
      name: string;
      ean: string | null;
      unit: string;
      quantity: string;
      min_stock: string | null;
      archived: boolean;
    }>(
      `SELECT p.name, p.ean, p.unit, COALESCE(m.q, 0) AS quantity, p.min_stock, p.archived_at IS NOT NULL AS archived
         FROM products p
    LEFT JOIN LATERAL (SELECT SUM(quantity_delta) AS q FROM stock_movements WHERE product_id = p.id) m ON true
        WHERE p.workspace_id = $1
        ORDER BY lower(p.name), p.id
        LIMIT ${MAX_ROWS}`,
      [auth.workspace.id],
    );
    return sendCsv(
      reply,
      'stock.csv',
      ['name', 'barcode', 'unit', 'quantity', 'minimum', 'archived'],
      rows.map((r) => [r.name, r.ean, r.unit, Number(r.quantity), r.min_stock === null ? null : Number(r.min_stock), r.archived ? 'yes' : 'no']),
      separator,
    );
  });

  app.get('/api/export/products.csv', async (request, reply) => {
    const auth = requireAuth(request);
    const { separator } = parse(exportQuerySchema, request.query);
    const { rows } = await db.query<{ name: string; ean: string | null; unit: string; min_stock: string | null; archived: boolean }>(
      `SELECT name, ean, unit, min_stock, archived_at IS NOT NULL AS archived
         FROM products WHERE workspace_id = $1 ORDER BY lower(name), id LIMIT ${MAX_ROWS}`,
      [auth.workspace.id],
    );
    return sendCsv(
      reply,
      'products.csv',
      ['name', 'barcode', 'unit', 'minimum', 'archived'],
      rows.map((r) => [r.name, r.ean, r.unit, r.min_stock === null ? null : Number(r.min_stock), r.archived ? 'yes' : 'no']),
      separator,
    );
  });

  app.get('/api/export/movements.csv', async (request, reply) => {
    const auth = requireAuth(request);
    const { separator } = parse(exportQuerySchema, request.query);
    const { rows } = await db.query<{
      created_at: Date;
      name: string;
      ean: string | null;
      quantity_delta: string;
      reason: string;
      note: string | null;
    }>(
      `SELECT m.created_at, p.name, p.ean, m.quantity_delta, m.reason, m.note
         FROM stock_movements m JOIN products p ON p.id = m.product_id
        WHERE m.workspace_id = $1
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT ${MAX_ROWS}`,
      [auth.workspace.id],
    );
    return sendCsv(
      reply,
      'stock-movements.csv',
      ['date', 'product', 'barcode', 'change', 'reason', 'note'],
      rows.map((r) => [r.created_at, r.name, r.ean, Number(r.quantity_delta), r.reason, r.note]),
      separator,
    );
  });
}
