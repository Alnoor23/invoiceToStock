import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { MIGRATIONS_DIR } from './paths.js';
import { runMigrations } from './migrate.js';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);

try {
  const { applied, skipped } = await runMigrations(pool, MIGRATIONS_DIR);
  console.log(`Applied ${applied.length} migration(s), ${skipped.length} already up to date.`);
  for (const name of applied) console.log(`  + ${name}`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
