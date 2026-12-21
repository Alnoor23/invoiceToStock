import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Both `src/*.ts` (dev) and `dist/server.js` (production bundle) sit one level below
 * the package root, so the same relative path finds the migrations in either case.
 */
export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

/** The pictures of the demo's sample invoices. Found the same way as the migrations. */
export const SAMPLE_INVOICES_DIR = fileURLToPath(new URL('../sample-invoices', import.meta.url));

/** The version from this package's package.json, or "unknown" if it cannot be read. */
export function readVersion(): string {
  try {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : 'unknown';
  } catch {
    return 'unknown';
  }
}
