import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { deleteExpiredSessions } from './auth/sessions.js';
import { generateSetupCode, type SetupGate } from './auth/setup-code.js';
import { ConfigError, loadConfig, type Config } from './config.js';
import {
  createPool,
  deleteExpiredDemoWorkspaces,
  ensureDefaultWorkspace,
  ownerExists,
  waitForDatabase,
} from './db.js';
import { runMigrations } from './migrate.js';
import { MIGRATIONS_DIR, readVersion } from './paths.js';
import { loadVault } from './security/vault.js';

let config: Config;
try {
  config = loadConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(error.message);
    console.error('\nSee .env.example for every available setting.');
    process.exit(1);
  }
  throw error;
}

const pool = createPool(config.DATABASE_URL);
await waitForDatabase(pool);

if (config.AUTO_MIGRATE) {
  const { applied } = await runMigrations(pool, MIGRATIONS_DIR);
  if (applied.length > 0) console.log(`Applied migrations: ${applied.join(', ')}`);
}

// First-run protection: until an owner account exists, setup needs a code that only the server log shows.
const setupGate: SetupGate = { code: null };
if (!config.DEMO_MODE) {
  await ensureDefaultWorkspace(pool, config.COUNTRY_PACK);
  if (!(await ownerExists(pool))) setupGate.code = generateSetupCode();
}

// The built web app sits next to the API in the Docker image; override with WEB_DIST_DIR if needed.
const webDistDir =
  config.WEB_DIST_DIR ?? path.resolve(fileURLToPath(new URL('../../web/dist', import.meta.url)));

// Saved API keys are encrypted with a secret that lives outside the database (APP_SECRET or DATA_DIR/secret.key).
const vault = loadVault({ appSecret: config.APP_SECRET, dataDir: config.DATA_DIR });
if (!vault) {
  console.warn(
    `Saved API keys are disabled: cannot read or create ${config.DATA_DIR}/secret.key. Make the folder writable or set APP_SECRET.`,
  );
}

const app = await buildApp({ config, db: pool, version: readVersion(), setupGate, webDistDir, vault });

// Housekeeping every 10 minutes: expired sessions everywhere, expired sandboxes in demo mode.
const cleanupTimer = setInterval(
  () => {
    const tasks: Promise<unknown>[] = [deleteExpiredSessions(pool)];
    if (config.DEMO_MODE) {
      tasks.push(
        deleteExpiredDemoWorkspaces(pool).then(
          (removed) => removed > 0 && app.log.info({ removed }, 'Removed expired demo workspaces'),
        ),
      );
    }
    Promise.all(tasks).catch((error) => app.log.error({ err: error }, 'Housekeeping failed'));
  },
  10 * 60 * 1000,
);
cleanupTimer.unref();

async function shutdown(signal: string) {
  app.log.info({ signal }, 'Shutting down');
  clearInterval(cleanupTimer);
  await app.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });

if (setupGate.code) {
  const where = config.PUBLIC_URL ?? 'the app in your browser';
  console.log(
    [
      '',
      '==================================================================',
      ' FIRST-RUN SETUP',
      ` Open ${where} and enter this setup code to create your account:`,
      '',
      `     ${setupGate.code}`,
      '',
      ' The code appears only in this log and changes every restart.',
      '==================================================================',
      '',
    ].join('\n'),
  );
}
