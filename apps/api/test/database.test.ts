// These tests need a real PostgreSQL and are skipped unless TEST_DATABASE_URL is set, e.g.
//   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
// CI runs them against a Postgres service container. Each test file works in its own schema,
// so the database can be shared and nothing outside that schema is touched.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteExpiredDemoWorkspaces, ensureDefaultWorkspace, waitForDatabase } from '../src/db.js';
import { checksum, loadMigrations, runMigrations } from '../src/migrate.js';
import { MIGRATIONS_DIR } from '../src/paths.js';

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describe('migration files', () => {
  it('are numbered, sorted and have stable checksums', async () => {
    const migrations = await loadMigrations(MIGRATIONS_DIR);
    expect(migrations.length).toBeGreaterThan(0);
    const names = migrations.map((m) => m.name);
    expect(names).toEqual([...names].sort());
    expect(names[0]).toBe('001_init.sql');
    expect(checksum('select 1')).toBe(checksum('select 1'));
    expect(checksum('select 1')).not.toBe(checksum('select 2'));
  });
});

describeDb('database schema', () => {
  const schema = `test_${randomUUID().replace(/-/g, '')}`;
  let pool: pg.Pool;

  const q = <R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: unknown[]) =>
    pool.query<R>(text, params);

  async function newWorkspace(kind: 'standard' | 'demo' = 'standard', expires = 'now() + interval \'1 hour\'') {
    const sql =
      kind === 'demo'
        ? `INSERT INTO workspaces (name, kind, expires_at) VALUES ('t', 'demo', ${expires}) RETURNING id`
        : `INSERT INTO workspaces (name) VALUES ('t') RETURNING id`;
    return (await q<{ id: string }>(sql)).rows[0]!.id;
  }

  async function newProduct(workspaceId: string, name = 'Leite', ean: string | null = null) {
    return (
      await q<{ id: string }>('INSERT INTO products (workspace_id, name, ean) VALUES ($1, $2, $3) RETURNING id', [
        workspaceId,
        name,
        ean,
      ])
    ).rows[0]!.id;
  }

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url, max: 1 });
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.end();
    // Every connection of this pool lands in the private schema.
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
    await waitForDatabase(pool, { attempts: 3, delayMs: 200 });
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.end();
  });

  it('applies migrations once and is idempotent', async () => {
    const first = await runMigrations(pool, MIGRATIONS_DIR);
    expect(first.applied).toContain('001_init.sql');
    const second = await runMigrations(pool, MIGRATIONS_DIR);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toContain('001_init.sql');
  });

  it('refuses to run when an applied migration was edited', async () => {
    await q(`UPDATE schema_migrations SET checksum = 'tampered' WHERE name = '001_init.sql'`);
    await expect(runMigrations(pool, MIGRATIONS_DIR)).rejects.toThrow(/was changed after it was applied/);
    const real = (await loadMigrations(MIGRATIONS_DIR))[0]!.checksum;
    await q(`UPDATE schema_migrations SET checksum = $1 WHERE name = '001_init.sql'`, [real]);
  });

  it('creates exactly one default workspace', async () => {
    const a = await ensureDefaultWorkspace(pool, 'pt');
    const b = await ensureDefaultWorkspace(pool, 'pt');
    expect(a).toBe(b);
  });

  it('computes stock as the sum of the ledger', async () => {
    const ws = await newWorkspace();
    const product = await newProduct(ws);
    await q(`INSERT INTO stock_movements (workspace_id, product_id, quantity_delta, reason)
             VALUES ($1, $2, 24, 'adjustment'), ($1, $2, -5, 'sale')`, [ws, product]);
    const { rows } = await q<{ quantity: string }>('SELECT quantity FROM product_stock WHERE product_id = $1', [product]);
    expect(Number(rows[0]!.quantity)).toBe(19);
  });

  it('shows zero stock for a product without movements', async () => {
    const ws = await newWorkspace();
    const product = await newProduct(ws, 'Azeite');
    const { rows } = await q<{ quantity: string }>('SELECT quantity FROM product_stock WHERE product_id = $1', [product]);
    expect(Number(rows[0]!.quantity)).toBe(0);
  });

  it('keeps the stock ledger append-only', async () => {
    const ws = await newWorkspace();
    const product = await newProduct(ws);
    const { rows } = await q<{ id: string }>(
      `INSERT INTO stock_movements (workspace_id, product_id, quantity_delta, reason)
       VALUES ($1, $2, 10, 'adjustment') RETURNING id`,
      [ws, product],
    );
    const id = rows[0]!.id;
    await expect(q('UPDATE stock_movements SET quantity_delta = 99 WHERE id = $1', [id])).rejects.toThrow(/append-only/);
    await expect(q('DELETE FROM stock_movements WHERE id = $1', [id])).rejects.toThrow(/append-only/);
    // A product with history cannot be deleted by itself either.
    await expect(q('DELETE FROM products WHERE id = $1', [product])).rejects.toThrow();
  });

  it('posts an invoice line to stock only once', async () => {
    const ws = await newWorkspace();
    const product = await newProduct(ws);
    const invoice = (await q<{ id: string }>(`INSERT INTO invoices (workspace_id) VALUES ($1) RETURNING id`, [ws])).rows[0]!.id;
    const line = (
      await q<{ id: string }>(
        `INSERT INTO invoice_lines (invoice_id, line_no, description, quantity) VALUES ($1, 1, 'Leite', 12) RETURNING id`,
        [invoice],
      )
    ).rows[0]!.id;
    const insert = () =>
      q(`INSERT INTO stock_movements (workspace_id, product_id, quantity_delta, reason, invoice_line_id)
         VALUES ($1, $2, 12, 'invoice', $3)`, [ws, product, line]);
    await insert();
    await expect(insert()).rejects.toThrow(/duplicate key/);
  });

  it('rejects the same document number from the same supplier', async () => {
    const ws = await newWorkspace();
    const supplier = (
      await q<{ id: string }>(`INSERT INTO suppliers (workspace_id, name, tax_id) VALUES ($1, 'Sumol', '500000000') RETURNING id`, [ws])
    ).rows[0]!.id;
    const insert = () =>
      q(`INSERT INTO invoices (workspace_id, supplier_id, doc_number) VALUES ($1, $2, 'FT 2026/1')`, [ws, supplier]);
    await insert();
    await expect(insert()).rejects.toThrow(/duplicate key/);
  });

  it('only lets demo workspaces expire', async () => {
    await expect(q(`INSERT INTO workspaces (name, kind) VALUES ('x', 'demo')`)).rejects.toThrow();
    await expect(
      q(`INSERT INTO workspaces (name, kind, expires_at) VALUES ('x', 'standard', now())`),
    ).rejects.toThrow();
  });

  it('removes expired demo workspaces with all their data, including the ledger', async () => {
    const expired = await newWorkspace('demo', `now() - interval '1 minute'`);
    const alive = await newWorkspace('demo');
    const product = await newProduct(expired);
    await q(`INSERT INTO stock_movements (workspace_id, product_id, quantity_delta, reason)
             VALUES ($1, $2, 5, 'adjustment')`, [expired, product]);
    await newProduct(alive);

    const removed = await deleteExpiredDemoWorkspaces(pool);
    expect(removed).toBe(1);

    const left = await q<{ id: string }>('SELECT id FROM workspaces WHERE id = ANY($1)', [[expired, alive]]);
    expect(left.rows.map((r) => r.id)).toEqual([alive]);
    const movements = await q('SELECT 1 FROM stock_movements WHERE workspace_id = $1', [expired]);
    expect(movements.rowCount).toBe(0);
  });
});
