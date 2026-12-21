import { audit } from './audit.js';
import { generatePassword, hashPassword } from './auth/password.js';
import { deleteUserSessions } from './auth/sessions.js';
import { ConfigError, loadConfig } from './config.js';
import { createPool, withTransaction } from './db.js';

const USAGE = `Invoice to Stock command line

Usage:
  reset-password <email>   Set a new random password for an owner account and sign it out everywhere

With Docker:
  docker compose exec app node apps/api/dist/cli.js reset-password you@example.com`;

async function resetPassword(emailArg: string | undefined): Promise<number> {
  const email = emailArg?.trim().toLowerCase();
  if (!email) {
    console.error(USAGE);
    return 1;
  }

  const config = loadConfig();
  const pool = createPool(config.DATABASE_URL);
  try {
    const { rows } = await pool.query<{ id: string; workspace_id: string }>(
      `SELECT id, workspace_id FROM users WHERE lower(email) = $1 AND role = 'owner'`,
      [email],
    );
    const user = rows[0];
    if (!user) {
      console.error(`No owner account found for ${email}`);
      return 1;
    }

    const password = generatePassword();
    const passwordHash = await hashPassword(password);
    await withTransaction(pool, async (tx) => {
      await tx.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, passwordHash]);
      await deleteUserSessions(tx, user.id);
      await audit(tx, { workspaceId: user.workspace_id, actor: 'cli' }, 'auth.password_reset', 'user', user.id);
    });

    console.log(`New password for ${email}:\n\n    ${password}\n\nSign in, then change it under Account.`);
    return 0;
  } finally {
    await pool.end();
  }
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case 'reset-password':
      return resetPassword(args[0]);
    default:
      console.error(USAGE);
      return command === undefined || command === 'help' || command === '--help' ? 0 : 1;
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : `Failed: ${(error as Error).message}`);
  process.exitCode = 1;
}
