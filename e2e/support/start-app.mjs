// Starts the built app for the end-to-end tests: a fresh database, a fresh data folder, then the real server.
//
//   node e2e/support/start-app.mjs <name> <port> [KEY=VALUE ...]
//
// It is the command Playwright runs for each app. Starting from nothing every time is what makes the first-run
// setup screen testable, and it keeps one run from depending on what an earlier one left behind.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const [name, port, ...pairs] = process.argv.slice(2);
if (!name || !port) {
  console.error('usage: start-app.mjs <name> <port> [KEY=VALUE ...]');
  process.exit(2);
}

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const run = join(here, '..', '.run');
mkdirSync(run, { recursive: true });

const admin = new URL(process.env.E2E_ADMIN_DATABASE_URL ?? process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres');
const databaseName = `its_e2e_${name}`;
const app = new URL(admin);
app.pathname = `/${databaseName}`;

const client = new pg.Client({ connectionString: admin.toString() });
await client.connect();
await client.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
await client.query(`CREATE DATABASE ${databaseName}`);
await client.end();

const dataDir = join(tmpdir(), `its-e2e-${name}`);
rmSync(dataDir, { recursive: true, force: true });
mkdirSync(dataDir, { recursive: true });

const extra = Object.fromEntries(pairs.map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]));
const child = spawn(process.execPath, [join(root, 'apps', 'api', 'dist', 'server.js')], {
  cwd: join(root, 'apps', 'api'),
  env: {
    ...process.env,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: port,
    LOG_LEVEL: 'warn',
    DATABASE_URL: app.toString(),
    DATA_DIR: dataDir,
    WEB_DIST_DIR: join(root, 'apps', 'web', 'dist'),
    // Many tests sign in within a minute; the limits themselves are covered by the API tests.
    LOGIN_RATE_LIMIT_PER_MINUTE: '1000',
    RATE_LIMIT_PER_MINUTE: '5000',
    DEMO_STARTS_PER_HOUR: '1000',
    ...extra,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});

// The first-run setup code is printed once in the server's output. The tests read it from here, the way a person would.
let seen = '';
child.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  seen += chunk.toString();
  const match = /\b([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})\b/.exec(seen);
  if (match) writeFileSync(join(run, `${name}.setup-code`), match[1]);
});

const stop = () => child.kill('SIGTERM');
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => process.exit(code ?? 0));
