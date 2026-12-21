import pg from 'pg';

/** Anything that can run a query: a pool, or a client inside a transaction. */
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<pg.QueryResult<R>>;
}

export interface Database extends Queryable {
  end(): Promise<void>;
}

export function createPool(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  // An idle client erroring (e.g. the database restarting) must not crash the process.
  pool.on('error', (error) => {
    console.error('Unexpected error on idle database client', error);
  });
  return pool;
}

/**
 * Run `fn` in a transaction: commit if it returns, roll back if it throws.
 * Use the `tx` it receives for every query that belongs to the transaction.
 */
export async function withTransaction<T>(
  pool: Pick<pg.Pool, 'connect'>,
  fn: (tx: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** True when the database answers a trivial query. Never throws. */
export async function isDatabaseUp(db: Queryable): Promise<boolean> {
  try {
    await db.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

/**
 * Wait for the database to accept connections. Containers often start at the same time as
 * Postgres, so retrying here saves self-hosters from fiddly startup ordering.
 */
export async function waitForDatabase(
  db: Queryable,
  { attempts = 15, delayMs = 2_000 }: { attempts?: number; delayMs?: number } = {},
): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (await isDatabaseUp(db)) return;
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw new Error(`Could not connect to the database after ${attempts} attempts. Check DATABASE_URL.`);
}

/** Delete expired demo sandboxes and, by cascade, everything inside them. Returns how many were removed. */
export async function deleteExpiredDemoWorkspaces(db: Queryable): Promise<number> {
  const result = await db.query(`DELETE FROM workspaces WHERE kind = 'demo' AND expires_at < now()`);
  return result.rowCount ?? 0;
}

/**
 * Self-hosted installs have one workspace. Make sure it exists so the UI always has
 * somewhere to put data. Demo mode creates a sandbox workspace per visitor instead.
 */
export async function ensureDefaultWorkspace(db: Queryable, country: string): Promise<string> {
  const existing = await db.query<{ id: string }>(
    `SELECT id FROM workspaces WHERE kind = 'standard' ORDER BY created_at LIMIT 1`,
  );
  const found = existing.rows[0];
  if (found) return found.id;

  const created = await db.query<{ id: string }>(
    `INSERT INTO workspaces (name, kind, country) VALUES ('Default', 'standard', $1) RETURNING id`,
    [country.toUpperCase()],
  );
  const row = created.rows[0];
  if (!row) throw new Error('Failed to create the default workspace');
  return row.id;
}

/** True when at least one owner account exists, i.e. first-run setup is finished. */
export async function ownerExists(db: Queryable): Promise<boolean> {
  const { rows } = await db.query(`SELECT 1 FROM users WHERE role = 'owner' LIMIT 1`);
  return rows.length > 0;
}
