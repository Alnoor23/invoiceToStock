// Shared setup for tests that need a real PostgreSQL (TEST_DATABASE_URL).
// Every context gets its own throwaway schema, so test files can run in parallel on one server.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import pg from 'pg';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import type { SetupGate } from '../src/auth/setup-code.js';
import { loadConfig, type Config } from '../src/config.js';
import { runMigrations } from '../src/migrate.js';
import { MIGRATIONS_DIR } from '../src/paths.js';
import { createVault, type Vault } from '../src/security/vault.js';

export const TEST_DB_URL = process.env.TEST_DATABASE_URL;

/** Hashing at production cost takes ~300 ms; tests that only need *a* valid hash use this cheap one. */
export const CHEAP_HASH = { N: 1024, r: 8, p: 1 };

export interface TestContext {
  app: FastifyInstance;
  pool: pg.Pool;
  config: Config;
  setupGate: SetupGate;
  /** The vault the app was built with (null when the test asked for none). */
  vault: Vault | null;
  schema: string;
  /** A connection string that lands in this context's schema (for subprocesses such as the CLI). */
  databaseUrl: string;
  close(): Promise<void>;
}

export async function createTestContext(
  env: Record<string, string> = {},
  setupCode: string | null = 'TEST-CODE-1234',
  /** Pass `null` to simulate a server that cannot keep secrets. Defaults to a vault with a fixed test secret. */
  vault: Vault | null = createVault(Buffer.from('test-master-secret-test-master-secret')),
  /** Folder with a built web app to serve, for tests of static files. */
  webDistDir?: string,
): Promise<TestContext> {
  if (!TEST_DB_URL) throw new Error('TEST_DATABASE_URL is not set');
  const schema = `test_${randomUUID().replace(/-/g, '')}`;

  const admin = new pg.Pool({ connectionString: TEST_DB_URL, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.end();

  const options = `-c search_path=${schema}`;
  const pool = new pg.Pool({ connectionString: TEST_DB_URL, options, max: 5 });
  await runMigrations(pool, MIGRATIONS_DIR);

  const databaseUrl = `${TEST_DB_URL}${TEST_DB_URL.includes('?') ? '&' : '?'}options=${encodeURIComponent(options)}`;
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DB_URL,
    RATE_LIMIT_PER_MINUTE: '100000',
    LOGIN_RATE_LIMIT_PER_MINUTE: '100000',
    AI_RATE_LIMIT_PER_MINUTE: '100000',
    ...env,
  });
  const setupGate: SetupGate = { code: setupCode };
  const app = await buildApp({ config, db: pool, version: 'test', setupGate, vault, ...(webDistDir && { webDistDir }) });

  return {
    app,
    pool,
    config,
    setupGate,
    vault,
    schema,
    databaseUrl,
    async close() {
      await app.close();
      await pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await pool.end();
    },
  };
}

/** Insert a standard workspace with one owner, bypassing the API (fast, cheap hash). */
export async function createOwner(
  ctx: Pick<TestContext, 'pool'>,
  { email, password, shopName = 'Test Shop' }: { email: string; password: string; shopName?: string },
): Promise<{ workspaceId: string; userId: string }> {
  const workspace = await ctx.pool.query<{ id: string }>(
    `INSERT INTO workspaces (name, kind) VALUES ($1, 'standard') RETURNING id`,
    [shopName],
  );
  const workspaceId = workspace.rows[0]!.id;
  const user = await ctx.pool.query<{ id: string }>(
    `INSERT INTO users (workspace_id, email, password_hash, role) VALUES ($1, $2, $3, 'owner') RETURNING id`,
    [workspaceId, email, await hashPassword(password, CHEAP_HASH)],
  );
  return { workspaceId, userId: user.rows[0]!.id };
}

/** The `its_session` cookie from a response as a request header value, or undefined. */
export function sessionCookie(response: LightMyRequestResponse): string | undefined {
  const cookie = response.cookies.find((c) => c.name === 'its_session');
  return cookie && cookie.value ? `its_session=${cookie.value}` : undefined;
}

export async function signIn(
  ctx: Pick<TestContext, 'app'>,
  email: string,
  password: string,
): Promise<string> {
  const response = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  const cookie = sessionCookie(response);
  if (response.statusCode !== 200 || !cookie) {
    throw new Error(`Sign-in failed in test helper: ${response.statusCode} ${response.body}`);
  }
  return cookie;
}

/** A tiny client bound to one session cookie: `const api = client(app, cookie); await api.get('/api/products')`. */
export function client(app: FastifyInstance, cookie?: string) {
  const send = (method: InjectOptions['method'], url: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({
      method,
      url,
      payload: payload as InjectOptions['payload'],
      headers: { ...(cookie ? { cookie } : {}), ...headers },
    });
  return {
    get: (url: string, headers?: Record<string, string>) => send('GET', url, undefined, headers),
    post: (url: string, payload?: unknown, headers?: Record<string, string>) => send('POST', url, payload, headers),
    put: (url: string, payload?: unknown, headers?: Record<string, string>) => send('PUT', url, payload, headers),
    patch: (url: string, payload?: unknown, headers?: Record<string, string>) => send('PATCH', url, payload, headers),
    delete: (url: string, headers?: Record<string, string>) => send('DELETE', url, undefined, headers),
  };
}
