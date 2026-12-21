import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export default function globalSetup() {
  const fixtures = join(here, '..', '.run', 'fixtures');
  rmSync(fixtures, { recursive: true, force: true });
  mkdirSync(fixtures, { recursive: true });
  execFileSync(process.execPath, ['--import', 'tsx', join(here, 'make-fixtures.mts'), fixtures], { stdio: 'inherit', cwd: join(here, '..', '..') });
}
